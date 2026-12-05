// Applies a saved light/dark choice before first paint, so the page never flashes the
// other theme. With no saved choice the stylesheet follows the device setting.
(function () {
  try {
    var t = localStorage.getItem("qshift.theme");
    if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
  } catch (e) {
    /* storage unavailable: follow the device setting */
  }
})();
