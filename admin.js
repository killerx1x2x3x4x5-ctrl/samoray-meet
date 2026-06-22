(() => {
  const $ = (selector, context = document) => context.querySelector(selector);
  const STORAGE_KEY = 'samoray_meetings_v1';

  const tbody = $('#meetingsTableBody');
  if (!tbody) return;

  const els = {
    total: $('#totalMeetings'),
    recorded: $('#recordedMeetings'),
    uploaded: $('#uploadedMeetings'),
    processing: $('#processingMeetings'),
    empty: $('#emptyState'),
    lastUpdated: $('#lastUpdated'),
    clear: $('#clearDemoData')
  };

  function getMeetings() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); }
    catch { return []; }
  }

  function formatDate(iso) {
    if (!iso) return '—';
    return new Intl.DateTimeFormat('ar', {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(iso));
  }

  function escapeHtml(value = '') {
    return String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  }

  function badge(text) {
    const isGood = /تم الرفع|تم التسجيل|نعم/.test(text || '');
    const isWarn = /جاري|تحضير|مباشر/.test(text || '');
    const cls = isGood ? 'success' : isWarn ? 'warning' : 'neutral';
    return `<span class="status-badge ${cls}">${text || '—'}</span>`;
  }

  function render() {
    const meetings = getMeetings();
    els.total.textContent = meetings.length;
    els.recorded.textContent = meetings.filter(m => /تم التسجيل/.test(m.recordingStatus || '')).length;
    els.uploaded.textContent = meetings.filter(m => /تم الرفع/.test(m.uploadStatus || '')).length;
    els.processing.textContent = meetings.filter(m => /جاري|تحضير|مباشر/.test(`${m.uploadStatus} ${m.recordingStatus}`)).length;
    els.lastUpdated.textContent = `آخر تحديث: ${new Intl.DateTimeFormat('ar', { timeStyle: 'short' }).format(new Date())}`;
    els.empty.hidden = meetings.length > 0;

    tbody.innerHTML = meetings.map(meeting => {
      const driveLink = meeting.driveUrl
        ? `<a class="table-link" href="${escapeHtml(meeting.driveUrl)}" target="_blank" rel="noopener">فتح Drive</a>`
        : '—';
      const fileLabel = meeting.fileName ? `<small>${escapeHtml(meeting.fileName)}</small>` : '<small>لا يوجد ملف بعد</small>';
      const roomLink = meeting.roomUrl || `meeting.html?room=${encodeURIComponent(meeting.roomId || '')}`;
      const interaction = `
        <small>مشاركة شاشة: ${meeting.screenShared ? 'نعم' : 'لا'}</small>
        <small>تفاعلات: ${meeting.reactions || 0}</small>
        <small>نوع التسجيل: ${escapeHtml(meeting.recordingMode || 'تسجيل عادي')}</small>
      `;
      return `
        <tr>
          <td><strong>${escapeHtml(meeting.roomId || '—')}</strong></td>
          <td>${formatDate(meeting.createdAt)}</td>
          <td>${meeting.duration || '00:00'}</td>
          <td>${meeting.participants || 1}</td>
          <td><a class="table-link" href="${escapeHtml(roomLink)}" target="_blank" rel="noopener">فتح/نسخ الرابط</a><small>${escapeHtml(roomLink)}</small></td>
          <td>${interaction}</td>
          <td>${badge(meeting.recordingStatus)}${fileLabel}</td>
          <td>${badge(meeting.uploadStatus)}${driveLink}</td>
          <td><a class="table-link" href="meeting.html?room=${encodeURIComponent(meeting.roomId || '')}">فتح الغرفة</a></td>
        </tr>`;
    }).join('');
  }

  els.clear?.addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEY);
    render();
  });

  render();
})();
