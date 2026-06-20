/* ============================================================
   IEC ERP — Iconografía v2 (rectilínea, fina, seria)
   Trazo 1.4 · uniones a inglete · sin redondeos blandos
   icon(name) -> SVG string ; hydrate via [data-ic]
   ============================================================ */
(function () {
  const P = {
    dashboard: '<rect x="3.5" y="3.5" width="7" height="7"/><rect x="13.5" y="3.5" width="7" height="7"/><rect x="3.5" y="13.5" width="7" height="7"/><rect x="13.5" y="13.5" width="7" height="7"/>',
    compute: '<rect x="4.5" y="3.5" width="15" height="17"/><path d="M8.5 3.5v-1.5h7v1.5"/><path d="M8 8h8M8 11.5h8M8 15h5"/>',
    cart: '<path d="M2.5 3.5h2.4l2.1 11h11"/><path d="M6.4 6.8h15l-1.7 6.6H7.8"/><rect x="7.6" y="18.6" width="2.6" height="2.6"/><rect x="16.4" y="18.6" width="2.6" height="2.6"/>',
    tag: '<path d="M3.5 3.5h7.6l9.4 9.4-7.6 7.6L3.5 11.1V3.5Z"/><rect x="6.4" y="6.4" width="3" height="3"/>',
    chart: '<path d="M4 3.5v17h16"/><path d="M7.5 16l3.5-4.5 3 2.5 4.5-6"/>',
    bolt: '<path d="M13 2.5 5 13h5l-1 8.5L19 11h-5l1-8.5H13Z"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M20.5 20.5 15.6 15.6"/>',
    bell: '<path d="M6 9.5a6 6 0 0 1 12 0c0 4 1.2 5.5 2 6.5H4c.8-1 2-2.5 2-6.5Z"/><path d="M9.5 19.5a2.5 2.5 0 0 0 5 0"/>',
    gear: '<path d="M10 2.5h4l.5 2.5 2 .9 2.2-1.3 2.7 2.7-1.3 2.2.9 2 2.5.5v4l-2.5.5-.9 2 1.3 2.2-2.7 2.7-2.2-1.3-2 .9L14 21.5h-4l-.5-2.5-2-.9-2.2 1.3-2.7-2.7 1.3-2.2-.9-2L0 12.5v-4l2.5-.5.9-2L2.1 3.8 4.8 1.1" transform="scale(0.82) translate(2.6 2.6)"/><circle cx="12" cy="12" r="3"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.6M12 19.4V22M22 12h-2.6M4.6 12H2M18.4 5.6 16.6 7.4M7.4 16.6 5.6 18.4M18.4 18.4 16.6 16.6M7.4 7.4 5.6 5.6"/>',
    moon: '<path d="M20 14.8A8.5 8.5 0 0 1 9.2 4 8.5 8.5 0 1 0 20 14.8Z"/>',
    half: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17Z" fill="currentColor" stroke="none"/>',
    caretLeft: '<path d="M14.5 5 8 12l6.5 7"/>',
    caretRight: '<path d="M9.5 5 16 12l-6.5 7"/>',
    caretDown: '<path d="M5.5 9 12 15.5 18.5 9"/>',
    caretUpDown: '<path d="M8 10l4-4.5 4 4.5M8 14l4 4.5 4-4.5"/>',
    arrowUpRight: '<path d="M6.5 17.5 17.5 6.5M8 6.5h9.5V16"/>',
    arrowDownRight: '<path d="M6.5 6.5 17.5 17.5M17.5 8v9.5H8"/>',
    arrowRight: '<path d="M3.5 12h16M13 5.5 19.5 12 13 18.5"/>',
    plus: '<path d="M12 4.5v15M4.5 12h15"/>',
    minus: '<path d="M4.5 12h15"/>',
    check: '<path d="M4.5 12.5 9.5 17.5 19.5 6.5"/>',
    checkCircle: '<circle cx="12" cy="12" r="8.5"/><path d="M8 12.2 11 15.2 16 9.4"/>',
    warning: '<path d="M12 3 22 20H2L12 3Z"/><path d="M12 9v4.5"/><rect x="11.4" y="16.4" width="1.2" height="1.2" fill="currentColor" stroke="none"/>',
    buildings: '<rect x="4.5" y="7.5" width="6.5" height="13"/><rect x="11" y="3.5" width="8.5" height="17"/><path d="M6.4 11h2.6M6.4 14.5h2.6M13.5 7h3.5M13.5 11h3.5M13.5 14.5h3.5"/>',
    funnel: '<path d="M3.5 5h17l-6.5 7.5v5l-4 2v-7L3.5 5Z"/>',
    sliders: '<path d="M4 8h7M16 8h4M4 16h4M13 16h7"/><rect x="11" y="6" width="4" height="4"/><rect x="8" y="14" width="4" height="4"/>',
    x: '<path d="M5.5 5.5 18.5 18.5M18.5 5.5 5.5 18.5"/>',
    user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
    dots: '<rect x="4.7" y="10.7" width="2.6" height="2.6"/><rect x="10.7" y="10.7" width="2.6" height="2.6"/><rect x="16.7" y="10.7" width="2.6" height="2.6"/>',
    download: '<path d="M12 3.5v11M7.5 10 12 14.5 16.5 10"/><path d="M4.5 17v3.5h15V17"/>',
    upload: '<path d="M12 14.5v-11M7.5 8 12 3.5 16.5 8"/><path d="M4.5 17v3.5h15V17"/>',
    focus: '<path d="M4 8.5V4h4.5M20 8.5V4h-4.5M4 15.5V20h4.5M20 15.5V20h-4.5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5.3l3.3 2"/>',
    file: '<path d="M5.5 3.5h8l5 5v12h-13V3.5Z"/><path d="M13 3.5V8.5h5"/><path d="M8.5 13h7M8.5 16.5h5"/>',
    package: '<path d="M12 3 20.5 7.7v8.6L12 21l-8.5-4.7V7.7L12 3Z"/><path d="M3.5 7.7 12 12.4l8.5-4.7M12 12.4V21"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><rect x="11.4" y="7.4" width="1.2" height="1.2" fill="currentColor" stroke="none"/>',
    lock: '<rect x="4.5" y="10" width="15" height="10.5"/><path d="M7.5 10V7.5a4.5 4.5 0 0 1 9 0V10"/><path d="M12 14v2.5"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
    eyeOff: '<path d="M4 4l16 16M9.5 5.9A10 10 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.6 3.3M6.4 8.2A16 16 0 0 0 2.5 12S6 18.5 12 18.5a9.6 9.6 0 0 0 2.6-.35M9.9 9.9a2.8 2.8 0 0 0 4 4"/>',
    bookmark: '<path d="M6 3.5h12v17l-6-3.6-6 3.6V3.5Z"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/>',
    copy: '<rect x="8" y="8" width="12" height="12"/><path d="M16 8V4H4v12h4"/>',
    pencil: '<path d="M14.5 5.5 18.5 9.5M4 20l1-4 11-11 3 3-11 11-4 1Z"/>',
    trash: '<path d="M4.5 6.5h15M9 6.5V4.5h6v2M6.5 6.5l1 14h9l1-14M10 10.5v6M14 10.5v6"/>',
    refresh: '<path d="M20 7.5A8.5 8.5 0 1 0 21 14"/><path d="M20.5 3.5v4.5H16"/>',
    snow: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5 4.2 16.5"/><path d="M9.5 4.5 12 6l2.5-1.5M9.5 19.5 12 18l2.5 1.5M4.2 10.2l.3 2.9 2.5 1.5M19.8 10.2l-.3 2.9-2.5 1.5"/>',
    money: '<rect x="3" y="6" width="18" height="12"/><circle cx="12" cy="12" r="2.6"/><path d="M6.5 9v6M17.5 9v6"/>',
    rows: '<rect x="3.5" y="4.5" width="17" height="6"/><rect x="3.5" y="13.5" width="17" height="6"/>',
    columns: '<rect x="4" y="4" width="7" height="16"/><rect x="13" y="4" width="7" height="16"/>',
    grid: '<rect x="3.5" y="3.5" width="17" height="17"/><path d="M3.5 9.5h17M3.5 15h17M9.5 3.5v17M15 3.5v17"/>',
    envelope: '<rect x="3" y="5" width="18" height="14"/><path d="M3.5 6 12 12.5 20.5 6"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><rect x="11.3" y="11.3" width="1.4" height="1.4" fill="currentColor" stroke="none"/>',
    handshake: '<path d="M3 8.5h4l3-2 4 2.5 4-2.5h3v8h-3l-4 4-2.5-2.5M14 11l-2.5 2.5L9 11"/>',
    truck: '<rect x="2.5" y="6.5" width="11" height="9"/><path d="M13.5 9.5h4l3 3v3h-7z"/><rect x="5.4" y="15.4" width="2.6" height="2.6"/><rect x="15.4" y="15.4" width="2.6" height="2.6"/>',
    flag: '<path d="M5 3.5v17M5 4.5s2-1 5-1 5 2 8 1v9c-3 1-5-1-8-1s-5 1-5 1"/>',
    layers: '<path d="M12 3 21 7.5l-9 4.5L3 7.5 12 3Z"/><path d="M3 12 12 16.5 21 12M3 16.5 12 21l9-4.5"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
    list: '<path d="M8 6.5h12M8 12h12M8 17.5h12"/><rect x="3.4" y="5.9" width="1.2" height="1.2" fill="currentColor" stroke="none"/><rect x="3.4" y="11.4" width="1.2" height="1.2" fill="currentColor" stroke="none"/><rect x="3.4" y="16.9" width="1.2" height="1.2" fill="currentColor" stroke="none"/>',
    star: '<path d="M12 3.5 14.6 9l6 .8-4.4 4.2 1.1 6L12 17.2 6.7 20l1.1-6L3.4 9.8l6-.8L12 3.5Z"/>',
    arrowsLeftRight: '<path d="M7 8 3.5 11.5 7 15M3.5 11.5H14M17 16l3.5-3.5L17 9M20.5 12.5H10"/>',
  };

  function svg(name, cls) {
    const inner = P[name];
    if (!inner) return '';
    return '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" width="24" height="24" fill="none" '
      + 'stroke="currentColor" stroke-width="1.45" stroke-linecap="butt" stroke-linejoin="miter" aria-hidden="true">'
      + inner + '</svg>';
  }
  window.icon = svg;
  window.ICON_NAMES = Object.keys(P);

  window.hydrateIcons = function (root) {
    (root || document).querySelectorAll('[data-ic]').forEach(function (el) {
      const name = el.getAttribute('data-ic');
      const cls = el.getAttribute('data-ic-cls') || '';
      el.innerHTML = svg(name, cls);
      el.removeAttribute('data-ic');
    });
  };
  if (document.readyState !== 'loading') window.hydrateIcons();
  else document.addEventListener('DOMContentLoaded', function () { window.hydrateIcons(); });
})();
