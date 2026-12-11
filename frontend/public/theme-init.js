(function () {
  try {
    var saved = JSON.parse(localStorage.getItem("b2v_theme") || '"auto"');
    var value = saved === "light" || saved === "dark" ? saved : null;
    if (!value) {
      value = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    document.documentElement.dataset.theme = value;
    document.documentElement.style.colorScheme = value;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", value === "dark" ? "#121a21" : "#f6f1e7");
  } catch (err) {
    /* keep the default theme */
  }
})();
