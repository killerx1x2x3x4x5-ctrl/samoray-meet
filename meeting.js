(() => {
  const $ = (selector, context = document) => context.querySelector(selector);
  const $$ = (selector, context = document) => [...context.querySelectorAll(selector)];
  const STORAGE_KEY = 'samoray_meetings_v1';

  const els = {
    localVideo: $('#localVideo'),
    screenVideo: $('#screenVideo'),
    screenPreview: $('#screenSharePreview'),
    stopShareBtn: $('#stopShareBtn'),
    startBtn: $('#startMeetingBtn'),
    endBtn: $('#endMeetingBtn'),
    copyBtn: $('#copyLinkBtn'),
    openGuestLinkBtn: $('#openGuestLinkBtn'),
    introText: $('#roomIntroText'),
    connectionStatus: $('#connectionStatus'),
    addGuestBtn: $('#addGuestBtn'),
    toggleMicBtn: $('#toggleMicBtn'),
    toggleCameraBtn: $('#toggleCameraBtn'),
    shareScreenBtn: $('#shareScreenBtn'),
    raiseHandBtn: $('#raiseHandBtn'),
    reactionToggleBtn: $('#reactionToggleBtn'),
    reactionBar: $('#reactionBar'),
    localReaction: $('#localReaction'),
    roomCode: $('#roomCode'),
    shareInput: $('#shareLinkInput'),
    timer: $('#meetingTimer'),
    recordingStatus: $('#recordingStatus'),
    uploadStatus: $('#uploadStatus'),
    meetingStatus: $('#meetingStatus'),
    deviceStatus: $('#localDeviceStatus'),
    cameraOffState: $('#cameraOffState'),
    meetingGrid: $('#meetingGrid'),
    participantCount: $('#participantCount'),
    participantBadge: $('#participantBadge'),
    participantList: $('#participantList'),
    activityFeed: $('#activityFeed'),
    result: $('#recordingResult'),
    download: $('#downloadRecording'),
    fileInfo: $('#recordingFileInfo'),
    stepCamera: $('#stepCamera'),
    stepRecord: $('#stepRecord'),
    stepUpload: $('#stepUpload'),
    stepDashboard: $('#stepDashboard')
  };

  if (!els.startBtn) return;

  const pageUrl = new URL(location.href);
  const isGuestJoin = pageUrl.searchParams.get('join') === 'guest';
  const roomId = pageUrl.searchParams.get('room') || `SM-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const cleanRoomUrl = new URL(location.href);
  cleanRoomUrl.searchParams.set('room', roomId);
  if (!isGuestJoin) cleanRoomUrl.searchParams.delete('join');
  history.replaceState(null, '', cleanRoomUrl.toString());

  const guestUrl = new URL(cleanRoomUrl.toString());
  guestUrl.searchParams.set('join', 'guest');
  const shareUrl = guestUrl.toString();
  els.roomCode.textContent = roomId;
  els.shareInput.value = shareUrl;
  if (els.openGuestLinkBtn) els.openGuestLinkBtn.href = shareUrl;
  if (isGuestJoin) {
    els.startBtn.textContent = 'انضمام للاجتماع';
    els.meetingStatus.textContent = 'جاهز للانضمام كعميل';
    els.roomCode.textContent = `${roomId} · عميل`;
    if (els.introText) els.introText.textContent = 'أنت الآن داخل رابط العميل. اضغط انضمام للاجتماع، ثم اسمح للكاميرا والمايك. إذا لم يظهر الطرف الآخر فمعناه أن Backend/Socket.IO غير متصل أو يحتاج TURN.';
  }

  let stream = null;
  let screenStream = null;
  let recorder = null;
  let chunks = [];
  let startedAt = null;
  let timerInterval = null;
  let guestCounter = 5;
  let currentMeeting = null;
  let micOn = true;
  let cameraOn = true;
  let handRaised = false;
  let reactionCount = 0;
  let screenShared = false;
  let recordingCanvas = null;
  let recordingCtx = null;
  let recordingFrameId = null;
  let latestReaction = '';
  let latestReactionUntil = 0;
  let recordedActivityLines = [];
  let recordedScreenAudioTrack = null;
  let compositeRecordingStream = null;
  let socket = null;
  let peerConnections = new Map();
  let remoteStreams = new Map();
  const localDisplayName = isGuestJoin ? 'العميل' : 'المضيف';
  const SIGNALING_URL = String(window.SAMORAY_SIGNALING_URL || '').replace(/\/$/, '');
  let rtcConfig = { iceServers: window.SAMORAY_ICE_SERVERS || [{ urls: 'stun:stun.l.google.com:19302' }] };

  function apiUrl(path) {
    return `${SIGNALING_URL}${path}`;
  }

  async function loadRtcConfig() {
    try {
      const response = await fetch(apiUrl('/api/config'), { cache: 'no-store' });
      if (!response.ok) return;
      const config = await response.json();
      if (Array.isArray(config.iceServers) && config.iceServers.length) {
        rtcConfig = { iceServers: config.iceServers };
      }
    } catch (_) {
      // Keep local fallback STUN config when backend config is unavailable.
    }
  }

  function getMeetings() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); }
    catch { return []; }
  }

  function saveMeeting(record) {
    const meetings = getMeetings();
    const index = meetings.findIndex(item => item.id === record.id);
    if (index >= 0) meetings[index] = { ...meetings[index], ...record };
    else meetings.unshift(record);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(meetings.slice(0, 80)));
  }

  function setStep(el, state) {
    if (!el) return;
    el.classList.remove('done', 'active', 'pending');
    el.classList.add(state);
  }

  function formatDuration(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const minutes = String(Math.floor(total / 60)).padStart(2, '0');
    const seconds = String(total % 60).padStart(2, '0');
    return `${minutes}:${seconds}`;
  }

  function logActivity(message) {
    const p = document.createElement('p');
    const time = new Intl.DateTimeFormat('ar', { timeStyle: 'short' }).format(new Date());
    p.innerHTML = `<b>${time}</b> ${message}`;
    els.activityFeed.prepend(p);
    pushRecordedActivity(message);
  }

  function startTimer() {
    startedAt = Date.now();
    timerInterval = setInterval(() => {
      els.timer.textContent = formatDuration(Date.now() - startedAt);
    }, 500);
  }

  function stopTimer() {
    clearInterval(timerInterval);
    return startedAt ? Date.now() - startedAt : 0;
  }

  function updateCurrentMeeting(patch) {
    if (!currentMeeting) return;
    currentMeeting = { ...currentMeeting, ...patch };
    saveMeeting(currentMeeting);
  }

  function getParticipants() {
    return $$('.participant-tile', els.meetingGrid).map((tile, index) => ({
      name: tile.dataset.name || tile.querySelector('.tile-overlay span, span')?.textContent || `مشارك ${index + 1}`,
      status: tile.classList.contains('local-tile')
        ? `${micOn ? 'مايك يعمل' : 'مايك مغلق'} · ${cameraOn ? 'كاميرا تعمل' : 'كاميرا مغلقة'}${handRaised ? ' · رافع اليد' : ''}`
        : tile.querySelector('small')?.textContent || 'بانتظار الانضمام',
      local: tile.classList.contains('local-tile'),
      hand: tile.classList.contains('hand-raised'),
      video: tile.querySelector('video')
    }));
  }

  function renderParticipantList() {
    const participants = getParticipants();
    const count = participants.length;
    els.participantCount.textContent = count;
    els.participantBadge.textContent = count;
    els.participantList.innerHTML = participants.map(participant => `
      <article class="participant-row ${participant.local ? 'is-local' : ''}">
        <span class="participant-dot">${participant.hand ? '✋' : participant.name.trim().slice(0, 1)}</span>
        <div>
          <strong>${participant.name}</strong>
          <small>${participant.status}</small>
        </div>
      </article>
    `).join('');
    if (currentMeeting) updateCurrentMeeting({ participants: count });
  }

  function setControlState(active) {
    [els.toggleMicBtn, els.toggleCameraBtn, els.shareScreenBtn, els.raiseHandBtn, els.reactionToggleBtn, els.endBtn]
      .forEach(button => { if (button) button.disabled = !active; });
  }

  function refreshDeviceUI() {
    const videoTracks = stream?.getVideoTracks() || [];
    const audioTracks = stream?.getAudioTracks() || [];
    videoTracks.forEach(track => { track.enabled = cameraOn; });
    audioTracks.forEach(track => { track.enabled = micOn; });

    $('.local-tile')?.classList.toggle('camera-off', !cameraOn);
    els.toggleCameraBtn.classList.toggle('is-off', !cameraOn);
    els.toggleMicBtn.classList.toggle('is-off', !micOn);
    els.toggleCameraBtn.innerHTML = `${cameraOn ? '🎥' : '🚫'} <span>${cameraOn ? 'الكاميرا' : 'الكاميرا مغلقة'}</span>`;
    els.toggleMicBtn.innerHTML = `${micOn ? '🎙️' : '🔇'} <span>${micOn ? 'المايك' : 'المايك مغلق'}</span>`;
    els.deviceStatus.textContent = `${cameraOn ? 'الكاميرا تعمل' : 'الكاميرا متوقفة'} · ${micOn ? 'المايك يعمل' : 'المايك متوقف'}`;
    renderParticipantList();
  }

  function pushRecordedActivity(message) {
    const time = new Intl.DateTimeFormat('ar', { timeStyle: 'short' }).format(new Date());
    recordedActivityLines.unshift(`${time} — ${message.replace(/<[^>]*>/g, '')}`);
    recordedActivityLines = recordedActivityLines.slice(0, 8);
  }

  function roundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function fillRounded(ctx, x, y, w, h, r, fillStyle, strokeStyle) {
    roundedRect(ctx, x, y, w, h, r);
    ctx.fillStyle = fillStyle;
    ctx.fill();
    if (strokeStyle) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  function drawFitVideo(ctx, video, x, y, w, h, cover = true) {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return false;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const videoRatio = vw / vh;
    const boxRatio = w / h;
    let dw = w;
    let dh = h;
    let dx = x;
    let dy = y;
    if (cover ? videoRatio > boxRatio : videoRatio < boxRatio) {
      dh = h;
      dw = h * videoRatio;
      dx = x - (dw - w) / 2;
    } else {
      dw = w;
      dh = w / videoRatio;
      dy = y - (dh - h) / 2;
    }
    ctx.save();
    roundedRect(ctx, x, y, w, h, 28);
    ctx.clip();
    ctx.drawImage(video, dx, dy, dw, dh);
    ctx.restore();
    return true;
  }

  function drawLabel(ctx, text, x, y, options = {}) {
    const {
      size = 32,
      weight = 800,
      color = '#ffffff',
      align = 'right',
      maxWidth = 560,
      font = 'Cairo, Arial, sans-serif'
    } = options;
    ctx.save();
    ctx.direction = 'rtl';
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.fillText(text, x, y, maxWidth);
    ctx.restore();
  }

  function drawPill(ctx, text, x, y, options = {}) {
    const {
      bg = 'rgba(216,170,75,.92)',
      color = '#06142b',
      size = 28,
      padX = 24,
      padY = 12,
      align = 'right'
    } = options;
    ctx.save();
    ctx.direction = 'rtl';
    ctx.font = `900 ${size}px Cairo, Arial, sans-serif`;
    const width = Math.min(620, ctx.measureText(text).width + padX * 2);
    const height = size + padY * 2;
    const left = align === 'right' ? x - width : x;
    fillRounded(ctx, left, y, width, height, height / 2, bg, 'rgba(255,255,255,.18)');
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.fillText(text, align === 'right' ? x - padX : x + padX, y + padY - 1, width - padX * 2);
    ctx.restore();
    return { width, height };
  }

  function drawTileChrome(ctx, x, y, w, h, name, status, active = false) {
    if (active) {
      roundedRect(ctx, x, y, w, h, 28);
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(216,170,75,.86)';
      ctx.stroke();
    }
    const overlayH = 76;
    fillRounded(ctx, x + 18, y + h - overlayH - 18, w - 36, overlayH, 20, 'rgba(3,10,23,.72)', 'rgba(255,255,255,.14)');
    drawLabel(ctx, name, x + w - 40, y + h - overlayH + 1, { size: 27, maxWidth: w - 210 });
    drawLabel(ctx, status, x + w - 40, y + h - overlayH + 39, { size: 18, weight: 700, color: 'rgba(255,255,255,.66)', maxWidth: w - 180 });
  }

  function drawPlaceholderParticipant(ctx, participant, x, y, w, h, index) {
    fillRounded(ctx, x, y, w, h, 28, 'rgba(6,20,43,.92)', 'rgba(255,255,255,.14)');
    if (participant.video && participant.video.readyState >= 2) {
      drawFitVideo(ctx, participant.video, x, y, w, h, true);
      drawTileChrome(ctx, x, y, w, h, participant.name || `مشارك ${index + 1}`, participant.status || 'متصل مباشر');
      if (participant.hand) drawPill(ctx, '✋ اليد مرفوعة', x + w - 26, y + 24, { size: 21 });
      return;
    }
    const gradient = ctx.createRadialGradient(x + w * .54, y + h * .34, 10, x + w * .54, y + h * .34, Math.min(w, h) * .48);
    gradient.addColorStop(0, 'rgba(216,170,75,.46)');
    gradient.addColorStop(1, 'rgba(29,118,211,.16)');
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, w, h);
    const avatarSize = Math.min(120, Math.max(76, w * .16));
    fillRounded(ctx, x + (w - avatarSize) / 2, y + (h - avatarSize) / 2 - 20, avatarSize, avatarSize, avatarSize / 2, 'rgba(255,255,255,.12)', 'rgba(255,255,255,.22)');
    drawLabel(ctx, participant.name?.trim().slice(0, 1) || String(index + 1), x + w / 2, y + (h - avatarSize) / 2 - 6, { size: 46, align: 'center', maxWidth: avatarSize, font: 'Montserrat, Cairo, Arial, sans-serif' });
    drawTileChrome(ctx, x, y, w, h, participant.name || `مشارك ${index + 1}`, participant.status || 'ينضم عبر الرابط');
    if (participant.hand) drawPill(ctx, '✋ اليد مرفوعة', x + w - 26, y + 24, { size: 21 });
  }

  function drawLocalParticipant(ctx, x, y, w, h) {
    fillRounded(ctx, x, y, w, h, 28, 'rgba(6,20,43,.95)', 'rgba(255,255,255,.14)');
    const drewVideo = cameraOn && drawFitVideo(ctx, els.localVideo, x, y, w, h, true);
    if (!drewVideo) {
      const gradient = ctx.createRadialGradient(x + w / 2, y + h / 2, 20, x + w / 2, y + h / 2, h * .7);
      gradient.addColorStop(0, 'rgba(29,118,211,.36)');
      gradient.addColorStop(1, 'rgba(6,20,43,.96)');
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y, w, h);
      drawLabel(ctx, cameraOn ? 'بانتظار تشغيل الكاميرا' : 'الكاميرا متوقفة', x + w / 2, y + h / 2 - 24, { size: 38, align: 'center', color: 'rgba(255,255,255,.78)' });
    }
    if (handRaised) drawPill(ctx, '✋ اليد مرفوعة', x + w - 26, y + 24, { size: 22 });
    if (latestReaction && Date.now() < latestReactionUntil) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '120px Apple Color Emoji, Segoe UI Emoji, sans-serif';
      ctx.shadowColor = 'rgba(0,0,0,.5)';
      ctx.shadowBlur = 32;
      ctx.fillText(latestReaction, x + w / 2, y + h / 2 - 24);
      ctx.restore();
    }
    drawTileChrome(ctx, x, y, w, h, 'أنت', `${micOn ? '🎙️ مايك يعمل' : '🔇 مايك مغلق'} · ${cameraOn ? '🎥 كاميرا تعمل' : '🚫 كاميرا مغلقة'}`, true);
  }

  function drawRecordingFrame() {
    if (!recordingCtx || !recordingCanvas) return;
    const ctx = recordingCtx;
    const W = recordingCanvas.width;
    const H = recordingCanvas.height;

    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#06142b');
    bg.addColorStop(.55, '#0b1d3b');
    bg.addColorStop(1, '#020816');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(216,170,75,.12)';
    ctx.beginPath();
    ctx.arc(1550, 80, 360, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(29,118,211,.16)';
    ctx.beginPath();
    ctx.arc(140, 980, 420, 0, Math.PI * 2);
    ctx.fill();

    fillRounded(ctx, 60, 40, W - 120, 94, 28, 'rgba(255,255,255,.075)', 'rgba(255,255,255,.13)');
    drawLabel(ctx, 'SAMORAY Meet — تسجيل كامل للاجتماع', W - 92, 66, { size: 31, color: '#ffffff', maxWidth: 760 });
    drawLabel(ctx, `الغرفة: ${roomId}`, 92, 68, { size: 24, align: 'left', color: 'rgba(255,255,255,.72)', font: 'Montserrat, Cairo, Arial, sans-serif' });
    drawPill(ctx, `● تسجيل مباشر  ${els.timer.textContent}`, W / 2 + 180, 61, { size: 23, bg: 'rgba(214,50,65,.92)', color: '#fff' });

    const screenActive = screenStream && els.screenVideo && els.screenVideo.readyState >= 2 && !els.screenPreview.hidden;
    const participants = getParticipants();

    if (screenActive) {
      fillRounded(ctx, 60, 160, 1260, 760, 32, 'rgba(0,0,0,.42)', 'rgba(216,170,75,.22)');
      drawFitVideo(ctx, els.screenVideo, 82, 184, 1216, 712, false);
      drawPill(ctx, '🖥️ مشاركة الشاشة ظاهرة في التسجيل', 1282, 198, { size: 22, bg: 'rgba(216,170,75,.94)' });

      drawLocalParticipant(ctx, 1360, 160, 500, 360);
      const otherParticipants = participants.filter(p => !p.local).slice(0, 3);
      otherParticipants.forEach((participant, index) => {
        const y = 548 + index * 124;
        fillRounded(ctx, 1360, y, 500, 104, 24, 'rgba(255,255,255,.065)', 'rgba(255,255,255,.11)');
        drawLabel(ctx, participant.name, 1832, y + 20, { size: 26, maxWidth: 360 });
        drawLabel(ctx, participant.status, 1832, y + 58, { size: 18, weight: 700, color: 'rgba(255,255,255,.60)', maxWidth: 360 });
        drawLabel(ctx, participant.hand ? '✋' : '●', 1396, y + 28, { size: 32, align: 'left', color: participant.hand ? '#d8aa4b' : 'rgba(255,255,255,.36)' });
      });
    } else {
      drawLocalParticipant(ctx, 60, 160, 860, 570);
      const gridParticipants = participants.filter(p => !p.local).slice(0, 4);
      const cells = [
        [950, 160, 445, 270],
        [1415, 160, 445, 270],
        [950, 460, 445, 270],
        [1415, 460, 445, 270]
      ];
      cells.forEach(([x, y, w, h], index) => {
        const participant = gridParticipants[index] || { name: `ضيف ${index + 1}`, status: 'ينضم عبر الرابط' };
        drawPlaceholderParticipant(ctx, participant, x, y, w, h, index);
      });
    }

    fillRounded(ctx, 60, 952, W - 120, 88, 30, 'rgba(3,10,23,.78)', 'rgba(255,255,255,.12)');
    drawLabel(ctx, `${micOn ? '🎙️ المايك يعمل' : '🔇 المايك مغلق'}     ${cameraOn ? '🎥 الكاميرا تعمل' : '🚫 الكاميرا مغلقة'}     ${handRaised ? '✋ اليد مرفوعة' : '✋ اليد غير مرفوعة'}     ${screenShared ? '🖥️ تم استخدام مشاركة الشاشة' : '🖥️ لم تبدأ مشاركة الشاشة'}`, W - 92, 978, { size: 25, color: 'rgba(255,255,255,.86)', maxWidth: W - 184 });

    fillRounded(ctx, 60, 752, 860, 178, 28, 'rgba(255,255,255,.07)', 'rgba(255,255,255,.11)');
    drawLabel(ctx, 'النشاط والتفاعلات داخل الاجتماع', 884, 778, { size: 28, color: '#d8aa4b', maxWidth: 760 });
    const lines = recordedActivityLines.slice(0, 4);
    if (!lines.length) lines.push('الغرفة جاهزة. انسخ الرابط وأرسله للعميل.');
    lines.forEach((line, index) => {
      drawLabel(ctx, line, 884, 818 + index * 28, { size: 20, weight: 700, color: 'rgba(255,255,255,.72)', maxWidth: 780 });
    });

    recordingFrameId = requestAnimationFrame(drawRecordingFrame);
  }

  function createCompositeRecordingStream(mediaStream) {
    recordingCanvas = document.createElement('canvas');
    recordingCanvas.width = 1920;
    recordingCanvas.height = 1080;
    recordingCtx = recordingCanvas.getContext('2d');
    drawRecordingFrame();
    const canvasStream = recordingCanvas.captureStream(30);
    mediaStream.getAudioTracks().forEach(track => canvasStream.addTrack(track));
    compositeRecordingStream = canvasStream;
    return canvasStream;
  }

  function stopCompositeRecorderCanvas() {
    if (recordingFrameId) cancelAnimationFrame(recordingFrameId);
    recordingFrameId = null;
    recordingCtx = null;
    recordingCanvas = null;
    compositeRecordingStream = null;
    recordedScreenAudioTrack = null;
  }

  async function startMeeting() {
    els.startBtn.disabled = true;
    els.meetingStatus.textContent = 'جارٍ طلب الإذن';
    els.recordingStatus.textContent = 'طلب إذن الكاميرا والمايك';
    setStep(els.stepCamera, 'active');
    logActivity('جاري طلب إذن الكاميرا والمايك.');

    currentMeeting = {
      id: `${roomId}-${Date.now()}`,
      roomId,
      roomUrl: shareUrl,
      createdAt: new Date().toISOString(),
      participants: $$('.participant-tile', els.meetingGrid).length,
      duration: '00:00',
      recordingStatus: 'جاري التحضير',
      uploadStatus: 'لم يبدأ',
      driveUrl: '',
      fileName: '',
      fileSize: '',
      micEnabled: micOn,
      cameraEnabled: cameraOn,
      screenShared: false,
      reactions: 0,
      recordingMode: 'تسجيل كامل لشاشة الاجتماع والتفاعلات'
    };
    saveMeeting(currentMeeting);

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true
      });
      els.localVideo.srcObject = stream;
      refreshDeviceUI();
      els.meetingStatus.textContent = 'اجتماع مباشر';
      els.recordingStatus.textContent = 'سيبدأ تسجيل شاشة الاجتماع كاملة الآن';
      setStep(els.stepCamera, 'done');
      setStep(els.stepRecord, 'active');
      startTimer();
      startRecording(stream);
      await loadRtcConfig();
      initSignaling();
      setControlState(true);
      updateCurrentMeeting({ recordingStatus: 'تسجيل كامل مباشر' });
      logActivity('بدأ الاجتماع وتم تشغيل التسجيل الكامل تلقائيًا: الفيديو، مشاركة الشاشة، الإيموجي، رفع اليد، وسجل النشاط.');
    } catch (error) {
      els.meetingStatus.textContent = 'تعذر البدء';
      els.recordingStatus.textContent = 'رفض الإذن أو حدث خطأ';
      els.deviceStatus.textContent = 'يرجى السماح للكاميرا والمايك';
      els.startBtn.disabled = false;
      setStep(els.stepCamera, 'pending');
      updateCurrentMeeting({ recordingStatus: 'فشل تشغيل الكاميرا', error: error.message });
      logActivity('تعذر تشغيل الكاميرا أو المايك.');
    }
  }

  function startRecording(mediaStream) {
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
      els.recordingStatus.textContent = 'المتصفح لا يدعم تسجيل شاشة الاجتماع الكاملة';
      updateCurrentMeeting({ recordingStatus: 'غير مدعوم في المتصفح' });
      logActivity('المتصفح لا يدعم تسجيل شاشة الاجتماع الكاملة.');
      return;
    }
    chunks = [];
    const options = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
      ? { mimeType: 'video/webm;codecs=vp9,opus' }
      : { mimeType: 'video/webm' };
    const compositeStream = createCompositeRecordingStream(mediaStream);
    recorder = new MediaRecorder(compositeStream, options);
    recorder.ondataavailable = event => {
      if (event.data && event.data.size) chunks.push(event.data);
    };
    recorder.onstart = () => {
      els.recordingStatus.textContent = 'تسجيل كامل: فيديو + شاشة + تفاعلات';
      setStep(els.stepRecord, 'done');
      updateCurrentMeeting({ recordingMode: 'تسجيل كامل لشاشة الاجتماع والتفاعلات' });
    };
    recorder.onstop = () => {
      stopCompositeRecorderCanvas();
      handleRecordingReady();
    };
    recorder.start(1000);
  }

  function handleRecordingReady() {
    const blob = new Blob(chunks, { type: 'video/webm' });
    const localUrl = URL.createObjectURL(blob);
    const fileName = `samoray-meet-full-${roomId}-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;
    const sizeMB = `${(blob.size / 1024 / 1024).toFixed(2)} MB`;

    els.download.href = localUrl;
    els.download.download = fileName;
    els.fileInfo.textContent = `${fileName} — ${sizeMB}`;
    els.result.hidden = false;
    els.recordingStatus.textContent = 'تم تجهيز ملف التسجيل الكامل';
    els.uploadStatus.textContent = 'جاري الرفع التجريبي';
    setStep(els.stepUpload, 'active');

    updateCurrentMeeting({
      duration: els.timer.textContent,
      recordingStatus: 'تم التسجيل الكامل',
      uploadStatus: 'جاري الرفع',
      fileName,
      fileSize: sizeMB,
      localDownloadReady: true,
      reactions: reactionCount,
      screenShared
    });

    logActivity('تم تجهيز التسجيل الكامل الذي يحتوي على الشاشة والتفاعلات، وجاري ربطه بمسار الرفع التجريبي.');
    uploadRecording(blob, fileName);
  }

  async function uploadRecording(blob, fileName) {
    const formData = new FormData();
    formData.append('recording', blob, fileName);
    formData.append('roomId', roomId);
    formData.append('meetingId', currentMeeting?.id || '');
    formData.append('duration', els.timer.textContent);
    formData.append('participants', String($$('.participant-tile', els.meetingGrid).length));

    try {
      const response = await fetch(apiUrl('/api/recordings/upload'), { method: 'POST', body: formData });
      if (!response.ok) throw new Error('Backend upload endpoint is not available');
      const result = await response.json();
      els.uploadStatus.textContent = 'تم الرفع إلى Google Drive';
      setStep(els.stepUpload, 'done');
      setStep(els.stepDashboard, 'done');
      updateCurrentMeeting({
        uploadStatus: 'تم الرفع إلى Google Drive',
        driveUrl: result.webViewLink || result.driveUrl || '',
        fileName
      });
      logActivity('تم رفع التسجيل إلى Google Drive.');
    } catch (error) {
      simulateDriveUpload(fileName);
    }
  }

  function simulateDriveUpload(fileName) {
    setTimeout(() => {
      const demoDriveUrl = 'https://drive.google.com/drive/folders/GOOGLE_DRIVE_FOLDER_ID';
      els.uploadStatus.textContent = 'تم الرفع — ربط تجريبي';
      setStep(els.stepUpload, 'done');
      setStep(els.stepDashboard, 'done');
      updateCurrentMeeting({
        uploadStatus: 'تم الرفع — ربط تجريبي',
        driveUrl: demoDriveUrl,
        fileName
      });
      logActivity('ظهر التسجيل داخل لوحة التحكم كرابط Google Drive تجريبي.');
    }, 1600);
  }

  function endMeeting() {
    els.endBtn.disabled = true;
    els.meetingStatus.textContent = 'تم إنهاء الاجتماع';
    const duration = stopTimer();
    els.timer.textContent = formatDuration(duration);
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    if (stream) stream.getTracks().forEach(track => track.stop());
    stopScreenShare(false);
    setControlState(false);
    els.startBtn.disabled = false;
    els.deviceStatus.textContent = 'تم إيقاف الكاميرا والمايك';
    $('.local-tile')?.classList.add('camera-off');
    updateCurrentMeeting({ duration: els.timer.textContent, endedAt: new Date().toISOString() });
    peerConnections.forEach(pc => pc.close());
    peerConnections.clear();
    if (socket) socket.disconnect();
    logActivity('تم إنهاء الاجتماع.');
  }

  function copyRoomLink() {
    navigator.clipboard?.writeText(shareUrl).then(() => {
      els.copyBtn.textContent = 'تم نسخ الرابط';
      logActivity('تم نسخ رابط الغرفة لإرساله للعميل.');
      setTimeout(() => els.copyBtn.textContent = 'نسخ الرابط', 1300);
    }).catch(() => {
      prompt('انسخ رابط الغرفة:', shareUrl);
    });
  }


  function setConnectionStatus(message, good = false) {
    if (!els.connectionStatus) return;
    els.connectionStatus.textContent = message;
    els.connectionStatus.classList.toggle('is-good', good);
  }

  function initSignaling() {
    if (socket || !stream) return;
    if (typeof window.io !== 'function') {
      setConnectionStatus('غير متصل: لم يتم تحميل Socket.IO. ارفع الموقع من خلال Backend أو فعّل رابط السيرفر في SAMORAY_SIGNALING_URL.', false);
      logActivity('مشكلة ربط: مكتبة Socket.IO غير موجودة، لذلك الجوال واللابتوب سيدخلان غرفًا منفصلة ظاهريًا.');
      return;
    }

    setConnectionStatus('جاري الاتصال بسيرفر الغرفة...', false);
    socket = window.io(SIGNALING_URL || undefined, {
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 5,
      timeout: 8000
    });

    socket.on('connect', () => {
      setConnectionStatus(`متصل بسيرفر الغرفة ✅ رقم الاتصال: ${socket.id.slice(0, 6)}`, true);
      socket.emit('join-room', { roomId, name: localDisplayName });
      logActivity(`تم الاتصال بسيرفر الغرفة كـ ${localDisplayName}. إذا دخل شخص آخر بنفس الرابط سيظهر هنا.`);
    });

    socket.on('connect_error', error => {
      setConnectionStatus('غير متصل بسيرفر الغرفة ❌ شغّل Backend Node.js أو اضبط SAMORAY_SIGNALING_URL', false);
      logActivity(`تعذر الاتصال بسيرفر الغرفة: ${error?.message || 'تحقق من Backend/HTTPS'}.`);
    });

    socket.on('disconnect', reason => {
      setConnectionStatus(`انقطع الاتصال بسيرفر الغرفة: ${reason}`, false);
      logActivity('انقطع اتصال Socket.IO، لذلك لن تظهر الأجهزة الأخرى حتى يعود السيرفر.');
    });

    socket.on('room-peers', async peers => {
      for (const peer of peers || []) {
        ensureRemoteTile(peer.id, peer.name || 'مشارك');
        if (shouldInitiatePeer(peer.id)) await createOffer(peer.id, peer.name || 'مشارك');
      }
      if (peers?.length) logActivity(`تم العثور على ${peers.length} مشارك داخل نفس الغرفة، جاري ربط الفيديو.`);
      else logActivity('أنت أول شخص داخل هذه الغرفة الآن. أرسل رابط المشاركة وانتظر دخول العميل.');
      renderParticipantList();
    });

    socket.on('peer-joined', async peer => {
      ensureRemoteTile(peer.id, peer.name || 'مشارك');
      logActivity(`${peer.name || 'مشارك'} انضم إلى نفس الغرفة عبر الرابط، جاري ربط الفيديو.`);
      if (shouldInitiatePeer(peer.id)) await createOffer(peer.id, peer.name || 'مشارك');
    });

    socket.on('signal', async payload => {
      await handleSignal(payload.from, payload.data, payload.name || 'مشارك');
    });

    socket.on('peer-left', peer => {
      removeRemoteTile(peer.id);
      closePeer(peer.id);
      logActivity(`${peer.name || 'مشارك'} غادر الاجتماع.`);
    });

    socket.on('room-event', payload => {
      handleRemoteRoomEvent(payload);
    });
  }

  function createPeer(peerId, name = 'مشارك') {
    if (peerConnections.has(peerId)) return peerConnections.get(peerId);
    const pc = new RTCPeerConnection(rtcConfig);
    stream.getTracks().forEach(track => pc.addTrack(track, stream));

    pc.onicecandidate = event => {
      if (event.candidate && socket) {
        socket.emit('signal', { to: peerId, data: { type: 'candidate', candidate: event.candidate } });
      }
    };

    pc.ontrack = event => {
      const [remoteStream] = event.streams;
      if (remoteStream) {
        remoteStreams.set(peerId, remoteStream);
        setRemoteStream(peerId, name, remoteStream);
      }
    };

    pc.onconnectionstatechange = () => {
      const tile = document.querySelector(`[data-peer-id="${peerId}"]`);
      const small = tile?.querySelector('.tile-overlay small');
      if (small) small.textContent = pc.connectionState === 'connected' ? 'متصل مباشر' : `الحالة: ${pc.connectionState}`;
      if (pc.connectionState === 'connected') logActivity(`${name} متصل الآن بالصوت والصورة.`);
      if (pc.connectionState === 'failed') logActivity(`تعذر ربط الفيديو مع ${name}. غالبًا تحتاج TURN Server إذا الطرف الثاني على شبكة جوال/راوتر مختلف.`);
    };

    peerConnections.set(peerId, pc);
    return pc;
  }

  function shouldInitiatePeer(peerId) {
    if (!socket?.id || !peerId) return false;
    return String(socket.id) < String(peerId);
  }

  async function createOffer(peerId, name = 'مشارك') {
    if (!socket || !stream) return;
    const pc = createPeer(peerId, name);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('signal', { to: peerId, data: { type: 'offer', sdp: pc.localDescription } });
  }

  async function handleSignal(from, data, name = 'مشارك') {
    if (!data || !stream) return;
    const pc = createPeer(from, name);
    try {
      if (data.type === 'offer') {
        ensureRemoteTile(from, name);
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('signal', { to: from, data: { type: 'answer', sdp: pc.localDescription } });
      } else if (data.type === 'answer') {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      } else if (data.type === 'candidate' && data.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
      }
    } catch (error) {
      logActivity('حدث خطأ أثناء ربط الاتصال بين الأجهزة.');
      console.error(error);
    }
  }

  function ensureRemoteTile(peerId, name = 'مشارك') {
    let tile = document.querySelector(`[data-peer-id="${peerId}"]`);
    if (tile) return tile;
    const placeholder = $('.placeholder-tile', els.meetingGrid);
    tile = document.createElement('article');
    tile.className = 'participant-tile remote-tile';
    tile.dataset.peerId = peerId;
    tile.dataset.name = name;
    tile.innerHTML = `
      <video class="remote-video" autoplay playsinline></video>
      <div class="tile-muted-state">بانتظار فيديو المشارك</div>
      <div class="reaction-pop" hidden>👍</div>
      <div class="tile-overlay"><span>${escapeText(name)}</span><small>جاري الاتصال...</small></div>
    `;
    if (placeholder) placeholder.replaceWith(tile);
    else els.meetingGrid.appendChild(tile);
    renderParticipantList();
    return tile;
  }

  function setRemoteStream(peerId, name, remoteStream) {
    const tile = ensureRemoteTile(peerId, name);
    const video = tile.querySelector('video');
    if (video.srcObject !== remoteStream) video.srcObject = remoteStream;
    tile.classList.add('has-stream');
    tile.querySelector('.tile-overlay small').textContent = 'متصل مباشر';
    renderParticipantList();
  }

  function removeRemoteTile(peerId) {
    const tile = document.querySelector(`[data-peer-id="${peerId}"]`);
    if (tile) tile.remove();
    remoteStreams.delete(peerId);
    renderParticipantList();
  }

  function closePeer(peerId) {
    const pc = peerConnections.get(peerId);
    if (pc) pc.close();
    peerConnections.delete(peerId);
  }

  function broadcastRoomEvent(type, payload = {}) {
    if (socket?.connected) socket.emit('room-event', { type, payload, roomId, name: localDisplayName });
  }

  function handleRemoteRoomEvent(event = {}) {
    const name = event.name || 'مشارك';
    if (event.type === 'reaction') {
      logActivity(`${name} أرسل تفاعل ${event.payload?.emoji || ''}.`);
      const tile = document.querySelector(`[data-peer-id="${event.from}"]`);
      const pop = tile?.querySelector('.reaction-pop');
      if (pop) {
        pop.textContent = event.payload?.emoji || '👍';
        pop.hidden = false;
        pop.classList.remove('pop-now');
        void pop.offsetWidth;
        pop.classList.add('pop-now');
        setTimeout(() => { pop.hidden = true; }, 1600);
      }
    }
    if (event.type === 'hand') {
      const tile = document.querySelector(`[data-peer-id="${event.from}"]`);
      tile?.classList.toggle('hand-raised', Boolean(event.payload?.raised));
      logActivity(event.payload?.raised ? `${name} رفع اليد.` : `${name} أنزل اليد.`);
      renderParticipantList();
    }
    if (event.type === 'device') {
      const tile = document.querySelector(`[data-peer-id="${event.from}"]`);
      const small = tile?.querySelector('.tile-overlay small');
      if (small) small.textContent = `${event.payload?.micOn ? 'مايك يعمل' : 'مايك مغلق'} · ${event.payload?.cameraOn ? 'كاميرا تعمل' : 'كاميرا مغلقة'}`;
      renderParticipantList();
    }
    if (event.type === 'screen') {
      logActivity(event.payload?.sharing ? `${name} بدأ مشاركة الشاشة.` : `${name} أوقف مشاركة الشاشة.`);
    }
  }

  function escapeText(value = '') {
    return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char]));
  }

  function addGuestTile() {
    const tile = document.createElement('article');
    tile.className = 'participant-tile placeholder-tile';
    tile.dataset.name = `ضيف ${guestCounter}`;
    tile.innerHTML = `<div class="avatar">${guestCounter}</div><span>ضيف ${String(guestCounter).padStart(2, '0')}</span><small>ينضم عبر رابط المشاركة</small>`;
    els.meetingGrid.appendChild(tile);
    logActivity(`تم تجهيز مكان لضيف ${guestCounter} داخل الاجتماع.`);
    guestCounter += 1;
    renderParticipantList();
  }

  function toggleMic() {
    if (!stream) return;
    micOn = !micOn;
    refreshDeviceUI();
    updateCurrentMeeting({ micEnabled: micOn });
    logActivity(micOn ? 'تم تشغيل المايك.' : 'تم إطفاء المايك.');
    broadcastRoomEvent('device', { micOn, cameraOn });
  }

  function toggleCamera() {
    if (!stream) return;
    cameraOn = !cameraOn;
    refreshDeviceUI();
    updateCurrentMeeting({ cameraEnabled: cameraOn });
    logActivity(cameraOn ? 'تم تشغيل الكاميرا.' : 'تم إطفاء الكاميرا.');
    broadcastRoomEvent('device', { micOn, cameraOn });
  }

  async function shareScreen() {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      logActivity('مشاركة الشاشة غير مدعومة في هذا المتصفح.');
      alert('مشاركة الشاشة غير مدعومة في هذا المتصفح. جرّب Chrome أو Edge على الكمبيوتر.');
      return;
    }

    try {
      screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      const [screenAudioTrack] = screenStream.getAudioTracks();
      if (screenAudioTrack && compositeRecordingStream) {
        recordedScreenAudioTrack = screenAudioTrack;
        compositeRecordingStream.addTrack(screenAudioTrack);
      }
      els.screenVideo.srcObject = screenStream;
      els.screenPreview.hidden = false;
      els.shareScreenBtn.classList.add('is-sharing');
      screenShared = true;
      updateCurrentMeeting({ screenShared: true });
      logActivity('بدأت مشاركة الشاشة وستظهر داخل ملف التسجيل.');
      replaceOutgoingVideoTrack(screenStream.getVideoTracks()[0]);
      broadcastRoomEvent('screen', { sharing: true });

      const [track] = screenStream.getVideoTracks();
      track.addEventListener('ended', () => stopScreenShare(true));
    } catch (error) {
      logActivity('تم إلغاء مشاركة الشاشة أو تعذر تشغيلها.');
    }
  }

  function replaceOutgoingVideoTrack(newTrack) {
    if (!newTrack) return;
    peerConnections.forEach(pc => {
      const sender = pc.getSenders().find(item => item.track && item.track.kind === 'video');
      if (sender) sender.replaceTrack(newTrack).catch(() => {});
    });
  }

  function restoreCameraTrackToPeers() {
    const cameraTrack = stream?.getVideoTracks?.()[0];
    if (cameraTrack) replaceOutgoingVideoTrack(cameraTrack);
  }

  function stopScreenShare(writeLog = true) {
    if (screenStream) screenStream.getTracks().forEach(track => track.stop());
    screenStream = null;
    els.screenVideo.srcObject = null;
    els.screenPreview.hidden = true;
    els.shareScreenBtn.classList.remove('is-sharing');
    restoreCameraTrackToPeers();
    broadcastRoomEvent('screen', { sharing: false });
    if (writeLog) logActivity('تم إيقاف مشاركة الشاشة وستظهر هذه الحركة في التسجيل.');
  }

  function toggleRaiseHand() {
    handRaised = !handRaised;
    $('.local-tile')?.classList.toggle('hand-raised', handRaised);
    els.raiseHandBtn.classList.toggle('is-active', handRaised);
    els.raiseHandBtn.innerHTML = `${handRaised ? '✋' : '✋'} <span>${handRaised ? 'اليد مرفوعة' : 'رفع اليد'}</span>`;
    renderParticipantList();
    logActivity(handRaised ? 'قمت برفع اليد داخل الاجتماع وستظهر في التسجيل.' : 'تم تنزيل اليد وستظهر في التسجيل.');
    broadcastRoomEvent('hand', { raised: handRaised });
  }

  function toggleReactions() {
    els.reactionBar.hidden = !els.reactionBar.hidden;
  }

  function sendReaction(emoji) {
    reactionCount += 1;
    latestReaction = emoji;
    latestReactionUntil = Date.now() + 2200;
    els.localReaction.textContent = emoji;
    els.localReaction.hidden = false;
    els.localReaction.classList.remove('pop-now');
    void els.localReaction.offsetWidth;
    els.localReaction.classList.add('pop-now');
    updateCurrentMeeting({ reactions: reactionCount });
    logActivity(`تم إرسال تفاعل ${emoji}.`);
    broadcastRoomEvent('reaction', { emoji });
    setTimeout(() => { els.localReaction.hidden = true; }, 1600);
  }

  els.startBtn.addEventListener('click', startMeeting);
  els.endBtn.addEventListener('click', endMeeting);
  els.copyBtn.addEventListener('click', copyRoomLink);
  els.addGuestBtn.addEventListener('click', addGuestTile);
  els.toggleMicBtn.addEventListener('click', toggleMic);
  els.toggleCameraBtn.addEventListener('click', toggleCamera);
  els.shareScreenBtn.addEventListener('click', shareScreen);
  els.stopShareBtn.addEventListener('click', () => stopScreenShare(true));
  els.raiseHandBtn.addEventListener('click', toggleRaiseHand);
  els.reactionToggleBtn.addEventListener('click', toggleReactions);
  els.reactionBar.addEventListener('click', event => {
    const button = event.target.closest('button[data-emoji]');
    if (!button) return;
    sendReaction(button.dataset.emoji);
  });

  renderParticipantList();
})();
