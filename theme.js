// Apply the saved theme and nav mode before first paint (no flash). Loaded as a
// blocking script in <head>; an external file so the page can forbid inline scripts.
(function () {
    try {
        var d = document.documentElement;
        var sysDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        d.setAttribute('data-theme', localStorage.getItem('helmet-theme') || (sysDark ? 'dark' : 'light'));
        var narrow = window.matchMedia('(max-width: 900px)').matches;
        if (narrow || localStorage.getItem('helmet-nav') === 'floating') d.setAttribute('data-nav', 'floating');
    } catch (e) {}
    document.documentElement.classList.add('preload');
})();
