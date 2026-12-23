"""Write a tiny random-weight llama-architecture GGUF that a real ``llama-server`` can load.

Used by the llama.cpp integration test (``tests/test_llamacpp_real.py``). The tokenizer is copied
from one of llama.cpp's vocabulary-only files (``models/ggml-vocab-llama-spm.gguf`` in the
llama.cpp repository, MIT); the weights are random, so the model's output is gibberish.

    python tests/tools/make_tiny_gguf.py VOCAB.gguf OUT.gguf

Needs the ``gguf`` package (MIT, from llama.cpp): ``pip install gguf``.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

CHATML = ("{% for m in messages %}{{ '<|im_start|>' + m['role'] + '\n' + m['content'] + '<|im_end|>' + '\n' }}"
          "{% endfor %}{% if add_generation_prompt %}{{ '<|im_start|>assistant\n' }}{% endif %}")


def make_tiny_gguf(vocab_path: str | Path, out_path: str | Path, *, n_embd: int = 64, n_head: int = 4,
                   n_layer: int = 2, n_ff: int = 128, n_ctx: int = 512, seed: int = 0) -> Path:
    import gguf

    reader = gguf.GGUFReader(str(vocab_path))

    def field(name: str):
        f = reader.fields.get(name)
        if f is None:
            return None
        if f.types and f.types[0] == gguf.GGUFValueType.ARRAY:
            sub = f.types[-1]
            if sub == gguf.GGUFValueType.STRING:
                return [bytes(f.parts[i]).decode("utf-8", errors="replace") for i in f.data]
            return [f.parts[i].tolist()[0] for i in f.data]
        if f.types[0] == gguf.GGUFValueType.STRING:
            return bytes(f.parts[f.data[0]]).decode()
        return f.parts[f.data[0]].tolist()[0]

    tokens = field("tokenizer.ggml.tokens")
    scores = field("tokenizer.ggml.scores")
    types = field("tokenizer.ggml.token_type")
    if not tokens:
        raise ValueError(f"{vocab_path} has no tokenizer")
    n_vocab = len(tokens)
    out_path = Path(out_path)
    w = gguf.GGUFWriter(str(out_path), "llama")
    w.add_name("lumi-tiny-random")
    w.add_context_length(n_ctx)
    w.add_embedding_length(n_embd)
    w.add_block_count(n_layer)
    w.add_feed_forward_length(n_ff)
    w.add_head_count(n_head)
    w.add_head_count_kv(n_head)
    w.add_rope_dimension_count(n_embd // n_head)
    w.add_layer_norm_rms_eps(1e-5)
    w.add_file_type(gguf.LlamaFileType.MOSTLY_F16)
    w.add_vocab_size(n_vocab)
    w.add_tokenizer_model(field("tokenizer.ggml.model") or "llama")
    pre = field("tokenizer.ggml.pre")
    if pre:
        w.add_tokenizer_pre(pre)
    w.add_token_list(tokens)
    if scores:
        w.add_token_scores(scores)
    if types:
        w.add_token_types(types)
    merges = field("tokenizer.ggml.merges")
    if merges:  # BPE vocabularies (qwen2, gpt2, ...)
        w.add_token_merges(merges)
    for key, add in (("tokenizer.ggml.bos_token_id", w.add_bos_token_id),
                     ("tokenizer.ggml.eos_token_id", w.add_eos_token_id),
                     ("tokenizer.ggml.unknown_token_id", w.add_unk_token_id)):
        v = field(key)
        if v is not None:
            add(int(v))
    w.add_add_bos_token(True)
    w.add_add_eos_token(False)
    w.add_chat_template(CHATML)

    rng = np.random.default_rng(seed)

    def rand(*shape: int) -> np.ndarray:
        return (rng.standard_normal(shape) * 0.02).astype(np.float32)

    # the two vocabulary-sized matrices dominate the file size: keep them in f16
    w.add_tensor("token_embd.weight", rand(n_vocab, n_embd).astype(np.float16))
    w.add_tensor("output_norm.weight", np.ones(n_embd, dtype=np.float32))
    w.add_tensor("output.weight", rand(n_vocab, n_embd).astype(np.float16))
    for i in range(n_layer):
        w.add_tensor(f"blk.{i}.attn_norm.weight", np.ones(n_embd, dtype=np.float32))
        for name in ("attn_q", "attn_k", "attn_v", "attn_output"):
            w.add_tensor(f"blk.{i}.{name}.weight", rand(n_embd, n_embd))
        w.add_tensor(f"blk.{i}.ffn_norm.weight", np.ones(n_embd, dtype=np.float32))
        w.add_tensor(f"blk.{i}.ffn_gate.weight", rand(n_ff, n_embd))
        w.add_tensor(f"blk.{i}.ffn_up.weight", rand(n_ff, n_embd))
        w.add_tensor(f"blk.{i}.ffn_down.weight", rand(n_embd, n_ff))
    w.write_header_to_file()
    w.write_kv_data_to_file()
    w.write_tensors_to_file()
    w.close()
    return out_path


if __name__ == "__main__":  # pragma: no cover
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    print(make_tiny_gguf(sys.argv[1], sys.argv[2]))
