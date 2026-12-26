const $ = (id) => document.getElementById(id);
$('camera').onclick = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    $('video').srcObject = stream;
    $('video').hidden = false;
    await $('video').play();
    $('camera-result').textContent = 'CAMERA_OK الكاميرا شغالة';
    setTimeout(() => { stream.getTracks().forEach((t) => t.stop()); $('video').hidden = true; }, 5000);
  } catch (e) {
    $('camera-result').textContent = 'CAMERA_BLOCKED الكاميرا غير متاحة (' + e.name + ')';
  }
};
$('location').onclick = () => {
  $('location-result').textContent = '...';
  navigator.geolocation.getCurrentPosition(
    () => { $('location-result').textContent = 'LOCATION_OK الموقع شغال'; },
    (e) => { $('location-result').textContent = 'LOCATION_BLOCKED الموقع غير متاح (' + e.code + ')'; },
    { enableHighAccuracy: true, timeout: 60000, maximumAge: 600000 },
  );
};
