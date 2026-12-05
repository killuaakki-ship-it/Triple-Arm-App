const fields = new URLSearchParams(location.search);
for (const field of ['device', 'server', 'at']) {
  const value = fields.get(field);
  document.getElementById(field).textContent = field === 'at' && value ? new Date(value).toLocaleString() : value;
}
const audio = document.getElementById('tone');
const volume = Math.min(100, Math.max(0, Number(fields.get('volume')) || 0));
const test = fields.get('test') === 'true';
if (test) {
  document.querySelector('h1').textContent = 'ТЕСТ RAID ALERT';
  document.getElementById('ack').hidden = true;
}
async function play() {
  if (fields.get('custom') === 'true') {
    const bytes = await window.trip['alarm-audio']();
    if (bytes) audio.src = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
  }
  audio.volume = volume / 100;
  await audio.play();
}
if (volume > 0) void play().catch(() => {});
document.getElementById('dismiss').addEventListener('click', () => window.close());
document.getElementById('ack').addEventListener('click', async () => {
  if (await window.trip.acknowledge(fields.get('id'))) window.close();
  else document.getElementById('feedback').textContent = 'Сервис не подтвердил запись.';
});
document.getElementById('snooze').addEventListener('click', async () => {
  audio.pause();
  await window.trip.snooze();
  document.getElementById('feedback').textContent = 'Звук отключён на 10 минут.';
});

