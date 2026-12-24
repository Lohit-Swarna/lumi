// Runs before first paint so the page never flashes the wrong theme.
// Stored choice wins; otherwise follow the operating system (dark is the default design).
(function () {
  try {
    var stored = localStorage.getItem("mm-theme");
    var light = stored ? stored === "light" : window.matchMedia("(prefers-color-scheme: light)").matches;
    if (light) document.documentElement.classList.add("light");
  } catch (e) {}
})();
