const data = await (await fetch('/data.json')).json();
document.getElementById('out').textContent = data.text;
document.getElementById('s').onclick = () => {
  navigator.vibrate(30);
  navigator.share({ title: 'Test', text: 'SHARED_TEXT', url: 'https://example.com/' });
};
