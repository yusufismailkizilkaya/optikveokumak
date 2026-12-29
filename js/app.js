/**
 * EvalBee Web - Main Application Controller
 */
(function (global) {
  'use strict';

  const state = {
    exams: [],
    students: [],
    results: [],
    activeExamId: null,
    activeAnswerSet: 'A',
    review: null,
    scanLoopId: null,
    lastAutoScanAt: 0
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function toast(msg, type = 'info') {
    const container = $('#toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  function getActiveExam() {
    return state.exams.find((e) => e.id === state.activeExamId) || null;
  }

  // Optikte "0300" kodlanan numara listedeki "300" ile eşleşsin
  const rollKey = (no) => String(no ?? '').replace(/^0+(?=\d)/, '');

  function studentsMap() {
    const map = new Map(state.students.map((s) => [rollKey(s.rollNo), s]));
    return { get: (no) => map.get(rollKey(no)) };
  }

  function switchView(viewName) {
    $$('.nav-tab').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === viewName));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${viewName}`));

    if (viewName !== 'scanner' && global.EvalBeeCameraManager.isRunning) {
      stopScannerCamera();
    }
    if (viewName === 'template') renderTemplateEditor();
    if (viewName === 'answer-key') renderAnswerKeyEditor();
    if (viewName === 'reports') renderReports();
    if (viewName === 'students') renderStudentsTable();
  }

  function updateBannerAndStats() {
    const exam = getActiveExam();
    const banner = $('#active-exam-banner');
    if (exam) {
      banner.classList.remove('hidden');
      $('#banner-exam-name').textContent = exam.name;
      const totalQ = global.EvalBeeModels.getTotalQuestions(exam);
      $('#banner-exam-meta').textContent = `(${exam.className} • ${totalQ} Soru • ${exam.rollDigits} Hane No)`;
    } else {
      banner.classList.add('hidden');
    }

    $('#stat-total-exams').textContent = state.exams.length;
    $('#stat-total-students').textContent = state.students.length;
    $('#stat-total-scans').textContent = state.results.length;
  }

  /* ==================== EXAMS VIEW ==================== */
  function renderExamsList() {
    const container = $('#exams-list');
    container.innerHTML = '';

    if (!state.exams.length) {
      container.innerHTML = '<div class="panel empty-state">Henüz sınav yok. "Yeni Sınav Oluştur" butonuna tıklayın.</div>';
      return;
    }

    state.exams.forEach((exam) => {
      const scanCount = state.results.filter((r) => r.examId === exam.id).length;
      const totalQ = global.EvalBeeModels.getTotalQuestions(exam);
      const card = document.createElement('div');
      card.className = `exam-card ${exam.id === state.activeExamId ? 'selected' : ''}`;
      card.innerHTML = `
        <div class="row-between">
          <div class="exam-card-title">${escapeHtml(exam.name)}</div>
          <span class="badge-free">${scanCount} Okuma</span>
        </div>
        <div class="exam-card-meta">
          <span>Sınıf: ${escapeHtml(exam.className)}</span>
          <span>Soru: ${totalQ}</span>
          <span>No: ${exam.rollDigits} hane</span>
          <span>Kitapçık: ${exam.examSets > 1 ? exam.examSets : 'Tek'}</span>
        </div>
        <div class="btn-group">
          <button class="btn btn-sm btn-primary" data-act="select">Seç</button>
          <button class="btn btn-sm btn-tonal" data-act="template">Şablon / Yazdır</button>
          <button class="btn btn-sm btn-tonal" data-act="scan">Tara</button>
          <button class="btn btn-sm btn-danger" data-act="delete">Sil</button>
        </div>
      `;

      card.querySelector('[data-act="select"]').onclick = () => selectExam(exam.id);
      card.querySelector('[data-act="template"]').onclick = () => { selectExam(exam.id); switchView('template'); };
      card.querySelector('[data-act="scan"]').onclick = () => { selectExam(exam.id); switchView('scanner'); };
      card.querySelector('[data-act="delete"]').onclick = async () => {
        if (!confirm(`"${exam.name}" sınavını silmek istediğinize emin misiniz?`)) return;
        await global.EvalBeeDB.delete('exams', exam.id);
        state.exams = state.exams.filter((e) => e.id !== exam.id);
        if (state.activeExamId === exam.id) {
          state.activeExamId = state.exams[0]?.id || null;
        }
        renderExamsList();
        updateBannerAndStats();
        toast('Sınav silindi.', 'success');
      };
      container.appendChild(card);
    });
  }

  function qText(examId, qNum) {
    const exam = state.exams.find((e) => e.id === examId) || getActiveExam();
    const l = global.EvalBeeModels.questionLabel(exam, qNum);
    return `${escapeHtml(l.subjectName)} ${l.no}`;
  }

  function selectExam(examId) {
    state.activeExamId = examId;
    renderExamsList();
    updateBannerAndStats();
  }

  /* ==================== TEMPLATE & A4 VIEW ==================== */
  function renderTemplateEditor() {
    const exam = getActiveExam();
    if (!exam) return;

    $('#tpl-exam-name').value = exam.name;
    $('#tpl-class-name').value = exam.className || '';
    $('#tpl-roll-digits').value = String(exam.rollDigits || 4);
    $('#tpl-exam-sets').value = String(exam.examSets || 4);
    $('#tpl-negative-ratio').value = String(exam.negativeRatio ?? 0.25);
    $('#tpl-include-qr').value = exam.includeQR ? '1' : '0';

    const subContainer = $('#subjects-container');
    subContainer.innerHTML = '';

    exam.subjects.forEach((sub, idx) => {
      const div = document.createElement('div');
      div.className = 'subject-item';
      div.innerHTML = `
        <div class="subject-grid">
          <label>Ders Adı
            <input type="text" class="sub-name" value="${escapeHtml(sub.name)}" />
          </label>
          <label>Soru Sayısı
            <input type="number" class="sub-qcount" min="1" max="100" value="${sub.questionCount}" />
          </label>
          <label>Şık Sayısı
            <select class="sub-ocount">
              <option value="3" ${sub.optionCount === 3 ? 'selected' : ''}>3 (A-C)</option>
              <option value="4" ${sub.optionCount === 4 ? 'selected' : ''}>4 (A-D)</option>
              <option value="5" ${sub.optionCount === 5 ? 'selected' : ''}>5 (A-E)</option>
            </select>
          </label>
          <label>Doğru Puanı
            <input type="number" step="0.25" class="sub-pmark" value="${sub.positiveMark || 1}" />
          </label>
          <button type="button" class="btn btn-sm btn-danger sub-remove" title="Dersi Sil">✕</button>
        </div>
      `;

      div.querySelector('.sub-remove').onclick = () => {
        if (exam.subjects.length <= 1) {
          toast('En az 1 ders olmalıdır.', 'error');
          return;
        }
        exam.subjects.splice(idx, 1);
        renderTemplateEditor();
      };

      ['input', 'change'].forEach((evt) => {
        div.addEventListener(evt, () => syncTemplateFromForm(false));
      });

      subContainer.appendChild(div);
    });

    renderSheetPreview(exam);
  }

  function syncTemplateFromForm(saveToDb = false) {
    const exam = getActiveExam();
    if (!exam) return;

    exam.name = $('#tpl-exam-name').value.trim() || 'Adsız Sınav';
    exam.className = $('#tpl-class-name').value.trim() || 'Genel';
    exam.rollDigits = Number($('#tpl-roll-digits').value) || 4;
    exam.examSets = Number($('#tpl-exam-sets').value) || 1;
    exam.negativeRatio = Number($('#tpl-negative-ratio').value) || 0;
    exam.includeQR = $('#tpl-include-qr').value === '1';

    const subEls = $$('#subjects-container .subject-item');
    exam.subjects = subEls.map((el, idx) => ({
      id: exam.subjects[idx]?.id || global.EvalBeeModels.uid('sub'),
      name: el.querySelector('.sub-name').value.trim() || `Bölüm ${idx + 1}`,
      questionCount: Math.max(1, Math.min(120, Number(el.querySelector('.sub-qcount').value) || 10)),
      optionCount: Number(el.querySelector('.sub-ocount').value) || 5,
      positiveMark: Number(el.querySelector('.sub-pmark').value) || 1,
      negativeMark: exam.negativeRatio
    }));
    exam.updatedAt = Date.now();

    renderSheetPreview(exam);
    updateBannerAndStats();

    if (saveToDb) {
      global.EvalBeeDB.put('exams', exam).then(() => {
        renderExamsList();
        toast('Şablon ve optik form ayarları kaydedildi.', 'success');
      });
    }
  }

  function renderSheetPreview(exam) {
    const canvas = $('#sheet-canvas');
    const layout = global.EvalBeeSheetRenderer.renderSheet(canvas, exam);
    $('#sheet-layout-summary').textContent =
      `A4 (1240×1754) • ${layout.questions.length} Soru • ${layout.numCols} Sütun • 4 Köşe Hizalama Karesi` + (layout.overflow ? ' • ⚠️ Sorular tek sayfaya sığmıyor, soru sayısını azaltın' : '');
  }

  /* ==================== ANSWER KEY VIEW ==================== */
  function renderAnswerKeyEditor() {
    const exam = getActiveExam();
    if (!exam) return;

    const setsCount = Number(exam.examSets) || 1;
    const tabsEl = $('#answer-set-tabs');
    tabsEl.innerHTML = '';

    const sets = global.EvalBeeModels.SET_LABELS.slice(0, setsCount);
    if (!sets.includes(state.activeAnswerSet)) state.activeAnswerSet = sets[0];

    sets.forEach((s) => {
      const btn = document.createElement('button');
      btn.className = `pill-tab ${s === state.activeAnswerSet ? 'active' : ''}`;
      btn.textContent = setsCount === 1 ? 'Tek Kitapçık' : `${s} Kitapçığı`;
      btn.onclick = () => {
        state.activeAnswerSet = s;
        renderAnswerKeyEditor();
      };
      tabsEl.appendChild(btn);
    });

    if (!exam.answerKeys) exam.answerKeys = {};
    if (!exam.answerKeys[state.activeAnswerSet]) exam.answerKeys[state.activeAnswerSet] = {};
    const currentKey = exam.answerKeys[state.activeAnswerSet];

    const grid = $('#answer-key-grid');
    grid.innerHTML = '';

    let qNum = 1;
    exam.subjects.forEach((sub) => {
      const head = document.createElement('h3');
      head.className = 'ak-subject';
      head.textContent = sub.name;
      grid.appendChild(head);
      for (let i = 0; i < sub.questionCount; i++) {
        const q = qNum++;
        const row = document.createElement('div');
        row.className = 'ak-row';
        row.innerHTML = `<span class="ak-qnum">${i + 1}.</span><div class="ak-opts"></div>`;
        const optsWrap = row.querySelector('.ak-opts');

        for (let o = 0; o < sub.optionCount; o++) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `ak-btn ${currentKey[q] === o ? 'selected' : ''}`;
          b.textContent = global.EvalBeeModels.OPTION_LABELS[o];
          b.onclick = () => {
            if (currentKey[q] === o) delete currentKey[q];
            else currentKey[q] = o;
            renderAnswerKeyEditor();
          };
          optsWrap.appendChild(b);
        }
        grid.appendChild(row);
      }
    });
  }

  /* ==================== CAMERA & OMR SCANNER VIEW ==================== */
  let scanAudioCtx = null;

  function unlockScanSound() {
    const AudioCtx = global.AudioContext || global.webkitAudioContext;
    if (!AudioCtx) return;
    if (!scanAudioCtx) {
      scanAudioCtx = new AudioCtx();
    }
    if (scanAudioCtx.state === 'suspended') {
      scanAudioCtx.resume().catch(() => {});
    }
  }

  function playScanSuccessSound() {
    try {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return;
      if (!scanAudioCtx) {
        scanAudioCtx = new AudioCtx();
      }
      if (scanAudioCtx.state === 'suspended') {
        scanAudioCtx.resume().catch(() => {});
      }

      const now = scanAudioCtx.currentTime;
      const playTone = (freq, startOffset, duration) => {
        const osc = scanAudioCtx.createOscillator();
        const gain = scanAudioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.22, now + startOffset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(scanAudioCtx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.01);
      };

      // Kısa ve net çift tonlu tarayıcı onay sesi
      playTone(1174.66, 0, 0.08);     // D6
      playTone(1567.98, 0.09, 0.13); // G6
    } catch (_) {}
  }

  function appendScannerLog(line) {
    const logEl = $('#scanner-log');
    logEl.textContent = `${line}\n${logEl.textContent}`.slice(0, 4000);
  }

  async function populateCameraDevices(selectedValue = '') {
    const select = $('#select-camera-device');
    const prevValue = selectedValue || select.value || '';
    const devices = await global.EvalBeeCameraManager.listDevices();
    select.innerHTML = '<option value="">Otomatik (Arka Kamera)</option>';
    devices.forEach((d, idx) => {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || `Kamera ${idx + 1}`;
      select.appendChild(opt);
    });
    if (prevValue && Array.from(select.options).some((o) => o.value === prevValue)) {
      select.value = prevValue;
    }
  }

  async function startScannerCamera() {
    const exam = getActiveExam();
    if (!exam) {
      toast('Lütfen önce bir sınav seçin.', 'error');
      return;
    }

    const video = $('#camera-video');
    const overlay = $('#camera-overlay');
    const statusOverlay = $('#camera-status-overlay');

    unlockScanSound();

    try {
      const deviceId = $('#select-camera-device').value;
      await global.EvalBeeCameraManager.start(video, deviceId);
      await populateCameraDevices(deviceId);

      statusOverlay.classList.add('hidden');
      $('#btn-start-camera').classList.add('hidden');
      $('#btn-stop-camera').classList.remove('hidden');
      $('#btn-capture-scan').disabled = false;

      if (video.videoWidth > 0 && video.videoHeight > 0) {
        overlay.width = video.videoWidth;
        overlay.height = video.videoHeight;
      }

      startScanLoop();
    } catch (err) {
      statusOverlay.classList.remove('hidden');
      statusOverlay.innerHTML = `<p>⚠️ ${escapeHtml(err.message)}</p>`;
      toast(err.message, 'error');
    }
  }

  function stopScannerCamera() {
    if (state.scanLoopId) {
      cancelAnimationFrame(state.scanLoopId);
      state.scanLoopId = null;
    }
    global.EvalBeeCameraManager.stop();
    $('#btn-start-camera').classList.remove('hidden');
    $('#btn-stop-camera').classList.add('hidden');
    $('#btn-capture-scan').disabled = true;
    $('#camera-status-overlay').classList.remove('hidden');
    $('#camera-status-overlay').innerHTML = '<p>Kamera durduruldu. Tekrar başlatabilir veya fotoğraf yükleyebilirsiniz.</p>';

    const overlay = $('#camera-overlay');
    overlay.getContext('2d').clearRect(0, 0, overlay.width, overlay.height);
  }

  function startScanLoop() {
    const video = $('#camera-video');
    const overlay = $('#camera-overlay');
    let frameTick = 0;

    function tick() {
      if (!global.EvalBeeCameraManager.isRunning) return;
      frameTick++;

      // Process every 8th animation frame (~7-8 fps) ONLY when real video frames exist (never 0x0)
      if (
        !state.review &&
        frameTick % 8 === 0 &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0 &&
        !video.paused &&
        !video.ended
      ) {
        const exam = getActiveExam();
        const thresholdPercent = Number($('#rng-darkness-threshold').value) || 38;
        if (overlay.width !== video.videoWidth || overlay.height !== video.videoHeight) {
          overlay.width = video.videoWidth;
          overlay.height = video.videoHeight;
        }
        const scanRes = global.EvalBeeOMRScanner.scanFrame(video, exam, { thresholdPercent });
        global.EvalBeeOMRScanner.drawCameraOverlay(overlay, scanRes);

        const autoScan = $('#chk-auto-scan').checked;
        const now = Date.now();
        if (scanRes.ok && autoScan && now - state.lastAutoScanAt > 2500) {
          state.lastAutoScanAt = now;
          handleCompletedScan(scanRes, exam);
          appendScannerLog(`Otomatik okuma başarılı! No: ${scanRes.rollNo}, Kitapçık: ${scanRes.examSet}`);
        }
      }
      state.scanLoopId = requestAnimationFrame(tick);
    }
    state.scanLoopId = requestAnimationFrame(tick);
  }

  function handleCompletedScan(scanRes, exam) {
    playScanSuccessSound();
    state.review = { scanRes, exam, editing: false, id: global.EvalBeeModels.uid('res') };
    $('#review-backdrop').classList.remove('hidden');
    $('.review-side').scrollTop = 0;
    renderReview();
  }

  /* ==================== ONAY / DÜZELTME EKRANI ==================== */
  function buildResult() {
    const { scanRes, exam, id } = state.review;
    const graded = global.EvalBeeGrader.gradeSheet(exam, scanRes.answers, scanRes.examSet);
    const st = studentsMap().get(scanRes.rollNo);
    return {
      graded,
      result: {
        id,
        examId: exam.id,
        rollNo: scanRes.rollNo,
        studentName: st ? st.name : 'Kayıtsız Öğrenci',
        examSet: scanRes.examSet,
        correct: graded.correct,
        incorrect: graded.incorrect,
        blank: graded.blank,
        net: graded.net,
        score: graded.score,
        details: graded.details,
        scannedAt: Date.now()
      }
    };
  }

  function findDuplicate(r) {
    return state.results.find((x) => x.examId === r.examId && x.rollNo === r.rollNo);
  }

  function renderReviewSummary() {
    const { scanRes, exam } = state.review;
    const { graded, result } = buildResult();
    const warnings = [];
    if (result.rollNo.includes('?')) warnings.push('Öğrenci numarası tam okunamadı.');
    if (result.examSet === '?') warnings.push('Kitapçık türü belirsiz.');
    if (findDuplicate(result)) warnings.push('Bu numara daha önce kaydedilmiş, onaylarsanız üzerine yazılır.');
    const multi = scanRes.answers.filter((a) => a.selectedOption === -2).length;
    if (multi) warnings.push(`${multi} soruda birden fazla işaret var.`);

    $('#review-summary').innerHTML = `
      <strong>${escapeHtml(result.studentName)}</strong> (No: ${escapeHtml(result.rollNo)}, Kitapçık: ${escapeHtml(result.examSet)})<br>
      Doğru ${result.correct} / Yanlış ${result.incorrect} / Boş ${result.blank} / Net ${result.net} / Puan ${result.score}
      ${warnings.map((w) => `<div class="review-warn">⚠️ ${w}</div>`).join('')}`;
    global.EvalBeeOMRScanner.drawWarpedResultPreview($('#review-canvas'), scanRes, graded);
  }

  function renderReview() {
    const { scanRes, exam, editing } = state.review;
    const labels = global.EvalBeeModels.OPTION_LABELS;
    renderReviewSummary();

    const fields = $('#review-fields');
    fields.innerHTML = '';
    if (editing) {
      fields.innerHTML = `<label>Öğrenci No <input type="text" id="review-roll" inputmode="numeric" value="${escapeHtml(scanRes.rollNo)}"></label>
        ${Number(exam.examSets) > 1 ? `<label>Kitapçık <select id="review-set">${global.EvalBeeModels.SET_LABELS.slice(0, exam.examSets)
          .map((l) => `<option ${l === scanRes.examSet ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}`;
      $('#review-roll').oninput = (e) => {
        scanRes.rollNo = e.target.value.trim() || '?';
        scanRes.rollMarkedCoords = [];
        renderReviewSummary();
      };
      const set = $('#review-set');
      if (set) {
        if (scanRes.examSet === '?') scanRes.examSet = set.value;
        set.onchange = () => {
          scanRes.examSet = set.value;
          scanRes.setMarkedCoords = [];
          renderReviewSummary();
        };
        renderReviewSummary();
      }
    }

    const box = $('#review-answers');
    box.innerHTML = '';
    let lastSubject = null;
    scanRes.answers.forEach((ans) => {
      if (ans.subjectId !== lastSubject) {
        lastSubject = ans.subjectId;
        box.insertAdjacentHTML('beforeend', `<h4>${escapeHtml(ans.subjectName)}</h4>`);
      }
      const row = document.createElement('div');
      row.className = 'review-row';
      const no = global.EvalBeeModels.questionLabel(exam, ans.qNum).no;
      const state_ = ans.selectedOption === -2 ? 'Çift' : ans.selectedOption === -1 ? 'Boş' : '';
      row.innerHTML = `<span class="ak-qnum">${no}.</span>`;
      ans.bubbles.forEach((bubble, o) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ak-btn ${bubble.isMarked ? 'selected' : ''}`;
        btn.textContent = labels[o];
        btn.disabled = !editing;
        btn.onclick = () => {
          ans.selectedOption = ans.selectedOption === o ? -1 : o;
          ans.bubbles.forEach((b, i) => { b.isMarked = i === ans.selectedOption; });
          const top = $('.review-side').scrollTop;
          renderReview();
          $('.review-side').scrollTop = top;
        };
        row.appendChild(btn);
      });
      row.insertAdjacentHTML('beforeend', `<span class="review-state">${state_}</span>`);
      box.appendChild(row);
    });

    $('#btn-review-edit').textContent = editing ? 'Düzeltme açık' : '✏️ Düzelt';
    $('#btn-review-edit').disabled = editing;
  }

  function closeReview() {
    state.review = null;
    state.lastAutoScanAt = Date.now() + 1500; // kağıdı değiştirmek için süre
    $('#review-backdrop').classList.add('hidden');
  }

  async function confirmReview() {
    if (!state.review) return;
    const { graded, result } = buildResult();
    if (result.rollNo.includes('?') || result.examSet === '?') {
      toast('Önce "Düzelt" ile öğrenci no / kitapçık bilgisini tamamlayın.', 'error');
      return;
    }
    const old = findDuplicate(result);
    if (old) result.id = old.id;
    $('#btn-review-confirm').disabled = true;
    try {
      await global.EvalBeeDB.put('results', result);
    } catch (err) {
      toast('Kaydedilemedi: ' + err.message, 'error');
      return;
    } finally {
      $('#btn-review-confirm').disabled = false;
    }
    if (old) state.results[state.results.indexOf(old)] = result;
    else state.results.push(result);

    $('#scan-result-empty').classList.add('hidden');
    $('#scan-result-card').classList.remove('hidden');
    $('#res-roll').textContent = result.rollNo;
    $('#res-student-name').textContent = result.studentName;
    $('#res-set').textContent = result.examSet;
    $('#res-score').textContent = `${result.score} Puan (${result.net} Net)`;
    $('#res-correct').textContent = result.correct;
    $('#res-wrong').textContent = result.incorrect;
    $('#res-empty').textContent = result.blank;
    global.EvalBeeOMRScanner.drawWarpedResultPreview($('#warped-preview-canvas'), state.review.scanRes, graded);

    updateBannerAndStats();
    renderExamsList();
    closeReview();
    toast(`Kaydedildi: No ${result.rollNo}, Puan ${result.score}`, 'success');
  }

  /* ==================== STUDENTS VIEW ==================== */
  function renderStudentsTable() {
    const query = ($('#student-search').value || '').toLowerCase().trim();
    const filtered = state.students.filter((s) =>
      String(s.rollNo).toLowerCase().includes(query) ||
      (s.name || '').toLowerCase().includes(query) ||
      (s.className || '').toLowerCase().includes(query)
    );

    $('#student-count-label').textContent = `${filtered.length} öğrenci`;
    const tbody = $('#students-tbody');
    tbody.innerHTML = '';

    filtered.forEach((s) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${escapeHtml(s.rollNo)}</strong></td>
        <td>${escapeHtml(s.name)}</td>
        <td>${escapeHtml(s.className || '')}</td>
        <td>${escapeHtml(s.contact || '')}</td>
        <td><div class="btn-group">
          <button class="btn btn-sm btn-tonal" data-edit>Düzenle</button>
          <button class="btn btn-sm btn-danger" data-del>Sil</button>
        </div></td>
      `;
      tr.querySelector('[data-edit]').onclick = () => openStudentForm(s);
      tr.querySelector('[data-del]').onclick = async () => {
        if (!confirm(`${s.name} (No: ${s.rollNo}) silinsin mi?`)) return;
        await global.EvalBeeDB.delete('students', s.rollNo);
        state.students = state.students.filter((x) => x.rollNo !== s.rollNo);
        renderStudentsTable();
        updateBannerAndStats();
        toast('Öğrenci silindi.', 'success');
      };
      tbody.appendChild(tr);
    });
  }

  function openStudentForm(old) {
    openModal(old ? 'Öğrenciyi Düzenle' : 'Öğrenci Ekle', `
      <form id="student-form" class="form-stack">
        <label>Öğrenci No <input type="text" id="st-roll" inputmode="numeric" required value="${escapeHtml(old?.rollNo)}" /></label>
        <label>Ad Soyad <input type="text" id="st-name" required value="${escapeHtml(old?.name)}" /></label>
        <label>Sınıf <input type="text" id="st-class" value="${escapeHtml(old?.className)}" /></label>
        <label>E-posta / Telefon <input type="text" id="st-contact" value="${escapeHtml(old?.contact)}" /></label>
        <button type="submit" class="btn btn-primary">Kaydet</button>
      </form>
    `);
    $('#student-form').onsubmit = async (e) => {
      e.preventDefault();
      const student = {
        rollNo: $('#st-roll').value.trim(),
        name: $('#st-name').value.trim(),
        className: $('#st-class').value.trim(),
        contact: $('#st-contact').value.trim()
      };
      const clash = state.students.some((x) => x !== old && rollKey(x.rollNo) === rollKey(student.rollNo));
      if (clash) {
        toast('Bu numara başka bir öğrenciye ait.', 'error');
        return;
      }
      await global.EvalBeeDB.put('students', student);
      if (old && old.rollNo !== student.rollNo) await global.EvalBeeDB.delete('students', old.rollNo);
      const idx = state.students.indexOf(old);
      if (idx >= 0) state.students[idx] = student;
      else state.students.push(student);
      closeModal();
      renderStudentsTable();
      updateBannerAndStats();
      toast('Öğrenci kaydedildi.', 'success');
    };
  }

  /* ==================== REPORTS VIEW ==================== */
  function renderReports() {
    const exam = getActiveExam();
    if (!exam) return;

    const examResults = state.results.filter((r) => r.examId === exam.id);
    const analytics = global.EvalBeeGrader.computeClassAnalytics(exam, examResults);
    const sMap = studentsMap();

    $('#rep-count').textContent = analytics.count;
    $('#rep-avg').textContent = analytics.avg;
    $('#rep-max').textContent = analytics.max;
    $('#rep-min').textContent = analytics.min;

    const tbody = $('#reports-tbody');
    tbody.innerHTML = '';

    const sorted = [...examResults].sort((a, b) => (b.score || 0) - (a.score || 0));
    sorted.forEach((r, idx) => {
      const st = sMap.get(r.rollNo);
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(r.rollNo)}</strong></td>
        <td>${escapeHtml(st ? st.name : r.studentName)}</td>
        <td>${escapeHtml(r.examSet)}</td>
        <td>${r.correct}</td>
        <td>${r.incorrect}</td>
        <td>${r.blank}</td>
        <td>${r.net}</td>
        <td><strong>${r.score}</strong></td>
        <td>
          <button class="btn btn-sm btn-tonal" data-detail>Detay</button>
          <button class="btn btn-sm btn-danger" data-del>Sil</button>
        </td>
      `;
      tr.querySelector('[data-detail]').onclick = () => showResultDetailModal(r, st);
      tr.querySelector('[data-edit]').onclick = () => openStudentForm(s);
      tr.querySelector('[data-del]').onclick = async () => {
        if (!confirm(`${s.name} (No: ${s.rollNo}) silinsin mi?`)) return;
        await global.EvalBeeDB.delete('results', r.id);
        state.results = state.results.filter((x) => x.id !== r.id);
        renderReports();
        updateBannerAndStats();
      };
      tbody.appendChild(tr);
    });

    const qaGrid = $('#question-analytics-grid');
    qaGrid.innerHTML = '';
    analytics.questionStats.forEach((qs) => {
      const card = document.createElement('div');
      card.className = 'qa-card';
      card.innerHTML = `
        <div class="row-between"><strong>${qText(getActiveExam().id, qs.qNum)}</strong><span>%${qs.successRate}</span></div>
        <div class="muted">D:${qs.correct} Y:${qs.incorrect} B:${qs.blank}</div>
        <div class="qa-bar"><div class="qa-bar-fill" style="width:${qs.successRate}%"></div></div>
      `;
      qaGrid.appendChild(card);
    });
  }

  function showResultDetailModal(result, student) {
    const opts = global.EvalBeeModels.OPTION_LABELS;
    const rowsHtml = (result.details || []).map((d) => {
      const mark = d.selectedOption >= 0 ? opts[d.selectedOption] : d.selectedOption === -2 ? 'Çift' : 'Boş';
      const key = d.correctOption !== null ? opts[d.correctOption] : '-';
      const badge = d.status === 'CORRECT' ? '✅' : d.status === 'UNATTEMPTED' ? '⚪' : '❌';
      return `<tr><td>${qText(result.examId, d.qNum)}</td><td>${mark}</td><td>${key}</td><td>${badge}</td></tr>`;
    }).join('');

    openModal(
      `Öğrenci Detayı: ${student ? student.name : result.rollNo}`,
      `<p><strong>No:</strong> ${escapeHtml(result.rollNo)} | <strong>Kitapçık:</strong> ${result.examSet} | <strong>Puan:</strong> ${result.score}</p>
       <div class="table-wrap"><table class="data-table"><thead><tr><th>Soru</th><th>İşaret</th><th>Doğru</th><th>Durum</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`
    );
  }

  /* ==================== MODAL HELPERS ==================== */
  function openModal(title, bodyHtml) {
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = bodyHtml;
    $('#modal-backdrop').classList.remove('hidden');
  }

  function closeModal() {
    $('#modal-backdrop').classList.add('hidden');
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ==================== INITIALIZATION ==================== */
  async function init() {
    await global.EvalBeeDB.init();
    $('#storage-indicator').textContent = global.EvalBeeDB.useFallback
      ? '● localStorage Aktif (Çevrimdışı)'
      : '● IndexedDB Aktif (Sınırsız)';

    state.exams = await global.EvalBeeDB.getAll('exams');
    state.students = await global.EvalBeeDB.getAll('students');
    state.results = await global.EvalBeeDB.getAll('results');

    // Seed an example exam on first launch so user can test immediately
    if (!state.exams.length) {
      const demo = global.EvalBeeModels.createExamTemplate({
        name: 'Örnek Deneme Sınavı (40 Soru)',
        className: '12-A',
        rollDigits: 4,
        examSets: 4
      });
      await global.EvalBeeDB.put('exams', demo);
      state.exams.push(demo);
    }

    state.activeExamId = state.exams[0].id;
    global.EvalBeeCameraManager.onLog = appendScannerLog;
    global.EvalBeeCameraManager.onDeviceChanged = (settings) => {
      if (settings && settings.deviceId) {
        populateCameraDevices(settings.deviceId);
      }
    };
    global.EvalBeeCameraManager.onError = (err) => {
      stopScannerCamera();
      const statusOverlay = $('#camera-status-overlay');
      statusOverlay.classList.remove('hidden');
      statusOverlay.innerHTML = `<p>⚠️ ${escapeHtml(err.message)}</p>`;
      toast(err.message, 'error');
    };

    wireEvents();
    renderExamsList();
    updateBannerAndStats();
  }

  function wireEvents() {
    $$('.nav-tab').forEach((btn) => {
      btn.onclick = () => switchView(btn.dataset.view);
    });
    $$('[data-jump]').forEach((btn) => {
      btn.onclick = () => switchView(btn.dataset.jump);
    });

    $('#modal-close').onclick = closeModal;
    $('#modal-backdrop').onclick = (e) => {
      if (e.target.id === 'modal-backdrop') closeModal();
    };

    // New Exam Modal
    $('#btn-new-exam').onclick = () => {
      openModal('Yeni Sınav Oluştur', `
        <form id="new-exam-form" class="form-stack">
          <label>Sınav Adı <input type="text" id="ne-name" required placeholder="Örn: 2026 LGS Deneme" /></label>
          <label>Sınıf / Grup <input type="text" id="ne-class" value="Genel" /></label>
          <div class="form-row">
            <label>Öğrenci No Hane <input type="number" id="ne-digits" min="2" max="8" value="4" /></label>
            <label>Kitapçık Türü
              <select id="ne-sets"><option value="1">Tek</option><option value="2">2 (A-B)</option><option value="4" selected>4 (A-D)</option></select>
            </label>
          </div>
          <button type="submit" class="btn btn-primary">Oluştur ve Şablona Git</button>
        </form>
      `);
      $('#new-exam-form').onsubmit = async (e) => {
        e.preventDefault();
        const exam = global.EvalBeeModels.createExamTemplate({
          name: $('#ne-name').value.trim(),
          className: $('#ne-class').value.trim(),
          rollDigits: Number($('#ne-digits').value),
          examSets: Number($('#ne-sets').value)
        });
        await global.EvalBeeDB.put('exams', exam);
        state.exams.unshift(exam);
        state.activeExamId = exam.id;
        closeModal();
        renderExamsList();
        updateBannerAndStats();
        switchView('template');
        toast('Yeni sınav oluşturuldu.', 'success');
      };
    };

    // Template controls
    ['#tpl-exam-name', '#tpl-class-name', '#tpl-roll-digits', '#tpl-exam-sets', '#tpl-negative-ratio', '#tpl-include-qr'].forEach((sel) => {
      $(sel).addEventListener('change', () => syncTemplateFromForm(false));
      $(sel).addEventListener('input', () => syncTemplateFromForm(false));
    });
    $('#btn-add-subject').onclick = () => {
      const exam = getActiveExam();
      if (!exam) return;
      exam.subjects.push(global.EvalBeeModels.createDefaultSubject(exam.subjects.length));
      renderTemplateEditor();
    };
    $('#btn-save-template').onclick = () => syncTemplateFromForm(true);
    $('#btn-print-sheet').onclick = () => {
      syncTemplateFromForm(false);
      window.print();
    };
    $('#btn-download-sheet-png').onclick = () => {
      syncTemplateFromForm(false);
      const canvas = $('#sheet-canvas');
      canvas.toBlob((blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${(getActiveExam()?.name || 'optik_form').replace(/\s+/g, '_')}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
    };

    // Answer Key controls
    $('#btn-save-answer-key').onclick = async () => {
      const exam = getActiveExam();
      if (!exam) return;
      await global.EvalBeeDB.put('exams', exam);
      toast('Cevap anahtarı kaydedildi.', 'success');
    };
    $('#btn-autofill-key').onclick = () => {
      const exam = getActiveExam();
      if (!exam) return;
      if (!exam.answerKeys) exam.answerKeys = {};
      const key = {};
      let q = 1;
      exam.subjects.forEach((s) => {
        for (let i = 0; i < s.questionCount; i++) {
          key[q++] = Math.floor(Math.random() * s.optionCount);
        }
      });
      exam.answerKeys[state.activeAnswerSet] = key;
      renderAnswerKeyEditor();
    };
    $('#btn-clear-key').onclick = () => {
      const exam = getActiveExam();
      if (!exam) return;
      if (exam.answerKeys) exam.answerKeys[state.activeAnswerSet] = {};
      renderAnswerKeyEditor();
    };

    // Scanner controls
    $('#btn-start-camera').onclick = startScannerCamera;
    $('#btn-stop-camera').onclick = stopScannerCamera;
    $('#btn-clear-log').onclick = () => { $('#scanner-log').textContent = ''; };
    $('#rng-darkness-threshold').oninput = (e) => {
      $('#lbl-threshold').textContent = `${e.target.value}%`;
    };
    $('#select-camera-device').onchange = async () => {
      if (global.EvalBeeCameraManager.isRunning) {
        await startScannerCamera();
      }
    };
    $('#btn-capture-scan').onclick = async () => {
      unlockScanSound();
      const video = $('#camera-video');
      const exam = getActiveExam();
      if (!exam) return;
      const thresholdPercent = Number($('#rng-darkness-threshold').value) || 38;

      let sourceEl = null;
      let bitmap = null;
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        sourceEl = video;
      } else {
        bitmap = await global.EvalBeeCameraManager.grabFallbackFrame();
        sourceEl = bitmap;
      }

      if (!sourceEl) {
        toast('Kamera karesi henüz hazır değil.', 'error');
        return;
      }

      const scanRes = global.EvalBeeOMRScanner.scanFrame(sourceEl, exam, { thresholdPercent });
      if (bitmap && typeof bitmap.close === 'function') bitmap.close();

      if (scanRes.ok) {
        handleCompletedScan(scanRes, exam);
        appendScannerLog(`Manuel tarama başarılı! No: ${scanRes.rollNo}`);
      } else {
        toast(scanRes.reason, 'error');
        appendScannerLog(`Manuel tarama başarısız: ${scanRes.reason}`);
      }
    };

    // Image file scan fallback
    $('#input-scan-image').onchange = (e) => {
      const file = e.target.files[0];
      const exam = getActiveExam();
      if (!file || !exam) return;
      const img = new Image();
      img.onload = () => {
        const thresholdPercent = Number($('#rng-darkness-threshold').value) || 38;
        const scanRes = global.EvalBeeOMRScanner.scanFrame(img, exam, { thresholdPercent });
        if (scanRes.ok) {
          handleCompletedScan(scanRes, exam);
          appendScannerLog(`Fotoğraftan okuma başarılı! No: ${scanRes.rollNo}, Kitapçık: ${scanRes.examSet}`);
        } else {
          toast(scanRes.reason, 'error');
          appendScannerLog(`Fotoğraftan okuma hatası: ${scanRes.reason}`);
        }
        URL.revokeObjectURL(img.src);
      };
      img.src = URL.createObjectURL(file);
      e.target.value = '';
    };

    $('#btn-review-confirm').onclick = confirmReview;
    $('#btn-review-edit').onclick = () => { state.review.editing = true; renderReview(); };
    $('#btn-review-cancel').onclick = closeReview;

    // Students
    $('#student-search').oninput = renderStudentsTable;
    $('#btn-add-student').onclick = () => openStudentForm();

    $('#input-import-students').onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        let text = new TextDecoder('utf-8').decode(reader.result);
        if (text.includes('\uFFFD')) text = new TextDecoder('windows-1254').decode(reader.result);
        const list = global.EvalBeeRoster.parseStudents(text);
        if (!list.length) {
          toast('Dosyada öğrenci bulunamadı. CSV dosyası seçtiğinizden emin olun.', 'error');
          return;
        }
        for (const item of list) {
          const idx = state.students.findIndex((x) => x.rollNo === item.rollNo);
          const student = { ...item, contact: item.contact || state.students[idx]?.contact || '' };
          await global.EvalBeeDB.put('students', student);
          if (idx >= 0) state.students[idx] = student;
          else state.students.push(student);
        }
        renderStudentsTable();
        updateBannerAndStats();
        const classes = new Set(list.map((x) => x.className).filter(Boolean)).size;
        toast(`${list.length} öğrenci, ${classes} sınıf içe aktarıldı.`, 'success');
      };
      reader.readAsArrayBuffer(file);
      e.target.value = '';
    };

    // Reports & Export
    $('#btn-export-csv').onclick = () => {
      const exam = getActiveExam();
      if (!exam) return;
      const examResults = state.results.filter((r) => r.examId === exam.id);
      global.EvalBeeExporter.exportResultsCSV(exam, examResults, studentsMap());
    };
    $('#btn-regrade-all').onclick = async () => {
      const exam = getActiveExam();
      if (!exam) return;
      const examResults = state.results.filter((r) => r.examId === exam.id);
      for (const r of examResults) {
        const pseudoAnswers = (r.details || []).map((d) => {
          const sub = exam.subjects.find((s) => s.id === d.subjectId) || exam.subjects[0];
          return {
            qNum: d.qNum,
            subjectId: d.subjectId,
            positiveMark: Number(sub?.positiveMark) || 1,
            selectedOption: d.selectedOption
          };
        });
        const graded = global.EvalBeeGrader.gradeSheet(exam, pseudoAnswers, r.examSet);
        r.correct = graded.correct;
        r.incorrect = graded.incorrect;
        r.blank = graded.blank;
        r.net = graded.net;
        r.score = graded.score;
        r.details = graded.details;
        await global.EvalBeeDB.put('results', r);
      }
      renderReports();
      toast('Tüm kağıtlar güncel cevap anahtarına göre yeniden puanlandı.', 'success');
    };

    // Backup Export / Import
    $('#btn-backup-export').onclick = async () => {
      const data = await global.EvalBeeDB.exportBackup();
      global.EvalBeeExporter.downloadJSON(data, `evalbee_yedek_${new Date().toISOString().slice(0, 10)}.json`);
      toast('Yedek dosyası indirildi.', 'success');
    };
    $('#input-backup-import').onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          await global.EvalBeeDB.importBackup(JSON.parse(reader.result));
          state.exams = await global.EvalBeeDB.getAll('exams');
          state.students = await global.EvalBeeDB.getAll('students');
          state.results = await global.EvalBeeDB.getAll('results');
          renderExamsList();
          updateBannerAndStats();
          toast('Yedek başarıyla geri yüklendi.', 'success');
        } catch (err) {
          toast('Yedek yüklenemedi: ' + err.message, 'error');
        }
      };
      reader.readAsText(file, 'UTF-8');
      e.target.value = '';
    };
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
