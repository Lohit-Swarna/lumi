"""Stand-in for PyAV in the desktop sidecar.

faster-whisper imports ``av`` at import time, but only uses it to decode audio *files*. The
MeetMind backend always hands it decoded 16 kHz PCM as numpy arrays, so PyAV is never called.
The PyAV wheels bundle an FFmpeg build that includes GPL components (libx264), so the desktop
sidecar ships this stub instead to keep the bundle under permissive licenses. Build with
``scripts/build-sidecar.sh --with-pyav`` to bundle the real PyAV.
"""

__version__ = "0.0.0-meetmind-stub"


def __getattr__(name: str):
    raise RuntimeError(
        "Audio file decoding (PyAV/FFmpeg) is not included in the MeetMind desktop backend; "
        "pass decoded PCM audio instead."
    )
