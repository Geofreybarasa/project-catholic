(() => {
  const mapElement = document.getElementById('parish-map');
  if (!mapElement) return;
  if (!window.L) {
    const message = mapElement.querySelector('.map-fallback');
    if (message) message.textContent = 'The map could not load. Parish cards remain available.';
    return;
  }
  const cards = [...document.querySelectorAll('[data-parish-card]')];
  const map = L.map(mapElement).setView([-0.0236, 37.9062], 6);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  const markers = cards.map((card) => {
    const lat = Number(card.dataset.lat);
    const lng = Number(card.dataset.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !card.dataset.lat || !card.dataset.lng) return null;
    const title = card.querySelector('h3')?.innerText ?? 'Parish';
    const link = card.querySelector('h3 a')?.getAttribute('href') ?? '#directory';
    const safeTitle = title.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const marker = L.marker([lat, lng]).bindPopup(`<strong>${safeTitle}</strong><br><a href="${link}">View parish</a>`).addTo(map);
    return { card, marker };
  }).filter(Boolean);
  mapElement.querySelector('.map-fallback')?.remove();
  const points = markers.map(({ marker }) => marker.getLatLng());
  if (points.length > 1) map.fitBounds(L.latLngBounds(points).pad(0.15));
  else if (points.length === 1) map.setView(points[0], 12);

  document.querySelectorAll('[data-filter]').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('[data-filter]').forEach((item) => item.classList.toggle('is-selected', item === button));
      const sundayOnly = button.dataset.filter === 'sunday';
      cards.forEach((card) => { card.hidden = sundayOnly && card.dataset.sunday !== 'yes'; });
      markers.forEach(({ card, marker }) => {
        if (sundayOnly && card.dataset.sunday !== 'yes') map.removeLayer(marker);
        else if (!map.hasLayer(marker)) marker.addTo(map);
      });
      map.invalidateSize();
    });
  });
})();
