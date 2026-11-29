import { audit, iou, readAnnotation, suppress } from './detection-core.mjs';
import { classNames, classify, detect, inScope } from './fruit-model.mjs';
import { classroomSamples, getSample, maskColor, maskFor, paintMask, sampleCondition, sampleReferences } from './junior-samples.mjs';

const $ = id => document.getElementById(id);
const pages = ['annotate', 'audit', 'pairs'];
const conditions = { base: '无遮挡基准', quarter: '约四分之一遮挡', half: '约一半遮挡', extra: '自定遮挡' };
const scopeName = value => value === 'fruit' ? '苹果与橙子' : '全部支持类别';
const photos = new Map();
const auditLog = new Map();
const pairLog = new Map();
const state = { page: 'annotate', photo: null, selected: '', comparison: null, mode: '', drag: null,
  exercise: null, busy: false, preview: false, classification: null, focus: '', guidedPair: null };

const threshold = () => Number($('threshold').value);
const refs = () => state.exercise ?? state.photo?.refs ?? [];
const selected = () => refs().find(box => box.id === state.selected);
const percent = value => value == null ? '—' : `${(value * 100).toFixed(1)}%`;
const score = value => value == null ? '—' : value.toFixed(3);
const level = value => value.toFixed(2);
const text = (tag, value) => Object.assign(document.createElement(tag), { textContent: value });
const option = (label, value) => new Option(label, value);
const sampleButtons = new Map();
const categoryButtons = document.querySelectorAll('[data-label]');

for (const [id, sample] of Object.entries(classroomSamples)) {
  const button = text('button', '');
  button.type = 'button';
  const image = new Image();
  image.src = `assets/junior/${sample.file}`;
  image.alt = '';
  button.append(image, text('span', sample.name));
  button.onclick = () => chooseSample(id);
  sampleButtons.set(id, button);
  $('sampleGallery').append(button);
}

for (const button of categoryButtons) {
  button.onclick = () => {
    $('category').value = button.dataset.label;
    if (state.preview) state.preview = false;
    render();
  };
}

for (const name of classNames) {
  $('category').add(option(name, name));
  $('boxLabel').add(option(name, name));
}

function notice(message = '', error = false) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
  $('notice').dataset.error = error;
}

async function task(action, message) {
  if (state.busy) return;
  state.busy = true;
  notice(message);
  syncButtons();
  try {
    await action();
  } catch (error) {
    notice(error.message, true);
  } finally {
    state.busy = false;
    render();
  }
}

async function openPhoto(blob, name, sample = '') {
  if (!blob || blob.size > 25 * 1024 * 1024) throw new Error('请选择不超过 25 MB 的图片。');
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    const key = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    let photo = photos.get(key);
    if (!photo) {
      photo = { key, name, blob, width: image.naturalWidth, height: image.naturalHeight, refs: null,
        predictions: null, condition: sampleCondition(sample) };
      photos.set(key, photo);
    }
    $('photo').src = url;
    const oldUrl = state.photo?.url;
    state.photo = { ...photo, data: photo, name, url, sample };
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    state.exercise = null;
    state.selected = '';
    state.comparison = null;
    state.classification = null;
    state.preview = false;
    state.focus = '';
    state.mode = '';
    state.drag = null;
    state.guidedPair = null;
    $('referenceMode').value = 'preset';
    $('sample').value = sample || 'local';
    $('photoName').textContent = name.replace(/\.[^.]+$/, '');
    $('auditCondition').value = photo.condition;
    refreshEditor();
    notice();
  } catch (error) {
    URL.revokeObjectURL(url);
    $('sample').value = state.photo?.sample || (state.photo ? 'local' : 'three');
    throw new Error(location.protocol === 'file:' ? '请用 HTTPS 或 localhost 打开平台，再选择图片。' : `无法打开照片。${error.message}`);
  }
}

const metadata = ({ key, name, width, height }) => ({ key, name, width, height });
function setReferences(boxes) {
  if (state.exercise) state.exercise = boxes;
  else state.photo.refs = state.photo.data.refs = boxes;
  if (!selected()) state.selected = boxes[0]?.id ?? '';
  state.comparison = null;
  state.mode = '';
  refreshEditor();
  render();
}

function selectPage() {
  const current = location.hash.slice(1);
  const next = pages.includes(current) ? current : pages[0];
  if (state.exercise && next !== 'annotate') {
    state.exercise = null;
    state.selected = '';
    refreshEditor();
    notice('已回到正式标注。');
  }
  state.page = next;
  state.mode = '';
  state.drag = null;
  state.focus = '';
  document.querySelectorAll('[data-page]').forEach(link => {
    if (link.dataset.page === next) link.setAttribute('aria-current', 'step');
    else link.removeAttribute('aria-current');
  });
  updateVisibility();
  render();
}

function updateVisibility() {
  for (const section of document.querySelectorAll('[data-section], [data-pair-detail]')) {
    const inPage = !section.dataset.section || section.dataset.section.split(' ').includes(state.page);
    const showDetails = !section.hasAttribute('data-pair-detail') || state.page !== 'pairs' || $('pairTeacher').checked;
    section.hidden = !inPage || !showDetails;
  }
}

function refreshEditor() {
  const list = $('selectedBox');
  list.replaceChildren(option('请选择人工框', ''), ...refs().map(box => option(`${box.label} ${Number(box.id.slice(1)) || box.id}`, box.id)));
  list.value = state.selected;
  const box = selected();
  $('boxEditor').hidden = !box;
  if (!box) return;
  $('boxId').value = box.id;
  if (!Array.from($('boxLabel').options).some(entry => entry.value === box.label)) {
    $('boxLabel').add(option(box.label, box.label));
  }
  $('boxLabel').value = box.label;
  $('boxNote').value = box.note;
  $('boxIgnore').checked = box.ignore;
}

function nextId() {
  let number = 1;
  while (refs().some(box => box.id === `F${String(number).padStart(2, '0')}`)) number++;
  return `F${String(number).padStart(2, '0')}`;
}

function addBox(box) {
  const id = nextId();
  state.selected = id;
  setReferences([...refs(), { ...box, id }]);
}

function updateBox(box) {
  const previous = state.selected;
  state.selected = box.id;
  setReferences(refs().map(item => item.id === previous ? box : item));
}

function enterDrawing(mode) {
  state.mode = state.mode === mode ? '' : mode;
  if (state.mode) state.preview = false;
  render();
}

function position(event) {
  const rect = $('stage').getBoundingClientRect();
  const limit = value => Math.min(1, Math.max(0, value));
  return { x: limit((event.clientX - rect.left) / rect.width), y: limit((event.clientY - rect.top) / rect.height) };
}

function rectangle(start, end) {
  return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.abs(start.x - end.x), h: Math.abs(start.y - end.y) };
}

function overlay(box, type, label, active = false) {
  const element = document.createElement('div');
  element.className = 'lab-box';
  element.dataset.type = type;
  element.dataset.active = active;
  element.dataset.box = box.id || '';
  Object.assign(element.style, { left: percent(box.x), top: percent(box.y), width: percent(box.w), height: percent(box.h) });
  if (label) element.append(text('span', label));
  return element;
}

function result() {
  if (!state.photo?.predictions) return null;
  const scope = $('scope').value;
  const boxes = suppress(state.photo.predictions.filter(box => inScope(box, scope)), threshold());
  const references = activeReferences()?.filter(box => inScope(box, scope));
  return { ...boxes, audit: references?.length ? audit(references, boxes.kept) : null };
}

function activeReferences() {
  if (state.page === 'audit' && state.photo?.sample && $('referenceMode').value === 'preset') {
    return sampleReferences(state.photo.sample);
  }
  return state.photo?.refs;
}

function view(result) {
  const drawing = state.page === 'annotate' && !state.preview;
  $('stage').dataset.draw = drawing;
  $('viewTitle').textContent = state.page === 'annotate' ? '照片与画框' : '照片与检测框';
  $('showRefsWrap').hidden = state.page === 'annotate';
  $('comparisonControls').hidden = state.page !== 'annotate';
  $('viewHelp').textContent = drawing ? '画框后松开鼠标。画错了就删除选中的框，再画一次。'
    : '绿框表示找对了。红色虚线提示漏掉的位置，橙框提示叫错名字或框到了别处。';
  $('compareBox').setAttribute('aria-pressed', state.mode === 'compare');
  $('redraw').setAttribute('aria-pressed', state.mode === 'redraw');
  $('overlap').textContent = selected() && state.comparison ? `交并比 ${iou(selected(), state.comparison).toFixed(3)}` : '';
  const nodes = [];
  if (drawing) {
    for (const box of refs()) nodes.push(overlay(box, box.ignore ? 'ignored' : 'reference', box.label, box.id === state.selected));
    if (state.comparison) nodes.push(overlay(state.comparison, 'draw', '对照框'));
    if (state.drag) nodes.push(overlay(rectangle(state.drag.start, state.drag.end), 'draw', ''));
  } else if (state.page === 'annotate' && result) {
    for (const box of result.kept) nodes.push(overlay(box, 'correct', `${box.label} ${score(box.score)}`));
  } else if (state.page !== 'annotate') {
    const marked = new Map();
    if (result?.audit) {
      for (const item of ['correct', 'wrong', 'duplicate']) {
        for (const { box } of result.audit[item]) marked.set(box.id, item);
      }
      for (const item of ['background', 'ignored']) {
        for (const box of result.audit[item]) marked.set(box.id, item);
      }
    }
    const missed = new Set(result?.audit?.missed.map(box => box.id));
    for (const box of (activeReferences() ?? []).filter(box => inScope(box, $('scope').value))) {
      if (!$('showRefs').checked && !missed.has(box.id) && state.focus !== box.id) continue;
      const type = box.ignore ? 'ignored' : missed.has(box.id) ? 'missed' : 'reference';
      nodes.push(overlay(box, type, `${box.label}${type === 'missed' ? ' · 漏掉' : ' · 参考'}`, state.focus === box.id));
    }
    if ($('showCandidates').checked) {
      for (const box of result?.removed ?? []) nodes.push(overlay(box, 'candidate', state.focus === box.id ? `${box.id} ${score(box.score)}` : '', state.focus === box.id));
    }
    for (const box of result?.kept ?? []) {
      const type = marked.get(box.id) ?? 'draw';
      const label = $('auditTools').open ? `${box.id} ${box.label} ${score(box.score)}` : box.label;
      nodes.push(overlay(box, type, label, state.focus === box.id));
    }
  }
  $('overlays').replaceChildren(...nodes);
}

function syncButtons() {
  const ready = !!state.photo && !state.busy;
  for (const id of ['savePhoto', 'classify', 'previewDetect', 'runDetect', 'exportRefs']) $(id).disabled = !ready;
  $('loadRefs').disabled = $('useRefs').disabled = !ready || !state.photo.sample || !!state.exercise;
  $('compareBox').disabled = !ready || !selected();
  $('clearComparison').disabled = !state.comparison;
  $('openPhoto').disabled = $('sample').disabled = state.busy;
  $('pairTarget').disabled = $('runPair').disabled = !ready || !classroomSamples[state.photo.sample];
  for (const [id, button] of sampleButtons) {
    button.disabled = state.busy;
    button.setAttribute('aria-pressed', id === state.photo?.sample);
  }
  for (const button of categoryButtons) button.setAttribute('aria-pressed', button.dataset.label === $('category').value);
  $('sixExercise').disabled = !ready || state.photo.sample !== 'base';
  $('sixExercise').textContent = state.exercise ? '退出六框练习' : '六框练习';
  document.querySelectorAll('[data-import]').forEach(button => { button.disabled = !ready || !!state.exercise; });
  $('recordAudit').disabled = $('recordPair').disabled = !ready || !result()?.audit;
  $('exportEvidence').disabled = !ready || !state.photo.predictions;
  $('auditCSV').disabled = !auditLog.size;
  $('pairCSV').disabled = !pairLog.size;
}

function renderComparison() {
  const panel = $('comparison');
  panel.hidden = state.page !== 'annotate' || (!state.classification && !state.preview);
  const rows = [];
  if (state.classification) {
    rows.push(text('p', `整图分类（英文类别／概率） ${state.classification.map(item => `${item.className} ${percent(item.probability)}`).join('　')}`));
  }
  if (state.preview) {
    const boxes = suppress(state.photo.predictions.filter(box => inScope(box, 'fruit')), 0.5).kept;
    rows.push(text('p', `目标检测（置信度至少 0.50） 苹果与橙子共 ${boxes.length} 个模型框。`));
    rows.push(text('button', '返回人工画框'));
    rows.at(-1).onclick = () => { state.preview = false; render(); };
  }
  panel.replaceChildren(...rows);
}

function summary(result) {
  const current = result?.audit;
  const metrics = current ? [
    ['实际目标', current.total], ['模型框', current.count], ['正确框', current.correct.length],
    ['位置漏检', current.missed.length], ['重复框', current.duplicate.length], ['背景／位置误检', current.background.length],
    ['错分类', current.wrong.length], ['召回率', percent(current.recall)], ['精确率', percent(current.precision)],
  ] : [];
  const chips = values => values.map(([label, value]) => {
    const item = text('div', '');
    item.className = 'lab-metric';
    item.append(text('strong', value), label);
    return item;
  });
  $('auditSummary').replaceChildren(...chips(metrics));
  const totalLabel = state.photo?.sample && $('referenceMode').value === 'preset' ? '实际水果' : '参考框';
  $('studentAuditMetrics').replaceChildren(...chips(current ? [
    [totalLabel, current.total], ['找对了', current.correct.length], ['没找对', current.total - current.correct.length],
  ] : []));
  $('studentAuditHint').textContent = current ? '点下面的提示，在照片上看它的位置。'
    : result ? `画面有 ${result.kept.length} 个检测框。自己的照片可以在活动 1 画完框后再来核对。` : '';
  const issues = current ? [
    ...current.missed.map(box => [box.id, `漏掉了${box.position ? `${box.position}的` : '一个'}${box.label}`]),
    ...current.wrong.map(({ box, target }) => [box.id, `把${target.position ? `${target.position}的` : '一个'}${target.label}叫成了${box.label}`]),
    ...current.duplicate.map(({ box }) => [box.id, '给同一个水果多画了框']),
    ...current.background.map(box => [box.id, '有一个框没对准水果']),
  ] : [];
  $('studentAuditIssues').replaceChildren(...issues.map(([id, name]) => {
    const item = text('li', '');
    item.append(focusButton(id, name));
    return item;
  }));
  if (current && !issues.length) $('studentAuditHint').textContent = '这张图都找对了。换一张样图看看。';
  $('thresholdValue').textContent = level(threshold());
  $('detectStatus').textContent = current
    ? `同类优先、一对一配对，交并比至少 0.50。模型输出 ${result.kept.length} 框，${current.ignored.length} 框不计分。`
    : result ? `模型输出 ${result.kept.length} 框。导入该图标注后可计算指标。`
      : '配对采用同类优先、一对一，交并比至少为 0.50。';
}

function renderGuidedPair() {
  const sample = state.photo?.sample;
  const available = !!classroomSamples[sample];
  $('pairEmpty').hidden = available;
  $('guidedPairPhotos').hidden = !available;
  $('pairTakeaway').hidden = !available || !state.guidedPair;
  if (!available) return;

  const targets = sampleReferences(sample);
  const selector = $('pairTarget');
  if (selector.dataset.sample !== sample) {
    selector.replaceChildren(...targets.map(box => option(`${box.position}的${box.label}`, box.id)));
    selector.value = targets.find(box => box.label === '橙子').id;
    selector.dataset.sample = sample;
  }
  const target = targets.find(box => box.id === selector.value);
  const mask = maskFor(target);
  const visible = { ...target, y: target.y + target.h / 2, h: target.h / 2 };
  const pair = state.guidedPair;
  const before = $('pairBefore');
  const after = $('pairAfter');
  if (before.getAttribute('src') !== state.photo.url) {
    before.src = state.photo.url;
    after.src = state.photo.url;
  }
  const card = overlay(mask, 'mask', '');
  card.style.backgroundColor = maskColor;
  $('pairBeforeBoxes').replaceChildren(pairBox(pair?.before, target, '观察对象'));
  $('pairAfterBoxes').replaceChildren(card, pairBox(pair?.after, visible, '可见部分'));
  $('pairBeforeResult').textContent = pair?.before.label ?? '';
  $('pairAfterResult').textContent = pair?.after.label ?? '';
  if (pair) $('pairTakeaway').textContent = `你观察的是${target.position}的${target.label}。原图${pair.before.label}，遮挡后${pair.after.label}。`;
}

function pairBox(outcome, target, caption) {
  return outcome?.box ? overlay(outcome.box, outcome.type, outcome.box.label) : overlay(target, 'reference', caption);
}

function pairOutcome(references, candidates, targetId) {
  const predictions = suppress(candidates.filter(box => inScope(box, 'fruit')), 0.5).kept;
  const report = audit(references, predictions);
  const correct = report.correct.find(pair => pair.target.id === targetId);
  if (correct) return { label: '找对了', type: 'correct', box: correct.box };
  const wrong = report.wrong.find(pair => pair.target.id === targetId);
  if (wrong) return { label: '叫错名字了', type: 'wrong', box: wrong.box };
  return { label: '没框到', type: 'missed' };
}

async function detectCurrentPhoto() {
  if (!state.photo.predictions) {
    await $('photo').decode();
    state.photo.predictions = state.photo.data.predictions = await detect($('photo'));
  }
  return state.photo.predictions;
}

async function runGuidedPair() {
  const references = sampleReferences(state.photo.sample);
  const target = references.find(box => box.id === $('pairTarget').value);
  const mask = maskFor(target);
  const before = await detectCurrentPhoto();
  const after = await detect(paintMask($('photo'), mask));
  const visible = { ...target, y: target.y + target.h / 2, h: target.h / 2 };
  const afterReferences = references.map(box => box.id === target.id ? visible : box);
  state.guidedPair = {
    before: pairOutcome(references, before, target.id),
    after: pairOutcome(afterReferences, after, target.id),
  };
  notice();
}

function render() {
  const counts = new Map();
  for (const box of refs()) {
    if (!box.ignore) counts.set(box.label, (counts.get(box.label) ?? 0) + 1);
  }
  const sampleCount = state.exercise ? `实物 ${sampleReferences('base').length} 个 · ` : '';
  $('labelCounts').textContent = `${sampleCount}已画 ${refs().length} 个框${Array.from(counts, ([name, count]) => ` · ${name} ${count} 个`).join('')}`;
  $('simpleEdit').hidden = !refs().length;
  $('exerciseNote').hidden = !state.exercise;
  const current = result();
  view(state.preview && state.page === 'annotate'
    ? { kept: suppress(state.photo.predictions.filter(box => inScope(box, 'fruit')), 0.5).kept }
    : current);
  renderComparison();
  if (state.page !== 'annotate') {
    summary(current);
    renderEvidence(current);
  }
  if (state.page === 'pairs') renderGuidedPair();
  syncButtons();
}

function table(container, heads, rows, empty) {
  const node = $(container);
  if (!rows.length) { node.replaceChildren(text('p', empty)); return; }
  const element = document.createElement('table');
  const header = element.createTHead().insertRow();
  for (const title of heads) header.append(text('th', title));
  const body = element.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().append(value ?? '—');
  }
  node.replaceChildren(element);
}

function focusButton(id, label = id) {
  const button = text('button', label);
  button.type = 'button';
  button.onclick = () => {
    state.focus = id;
    view(result());
    $('photoPanel').scrollIntoView({ block: 'nearest' });
  };
  return button;
}

function renderEvidence(result) {
  const rows = [];
  const current = result?.audit;
  if (current) {
    for (const [items, label] of [[current.correct, '正确'], [current.wrong, '错分类'], [current.duplicate, '重复框']]) {
      for (const item of items) rows.push([label, focusButton(item.target.id), focusButton(item.box.id), item.box.label, score(item.box.score), score(item.overlap)]);
    }
    for (const box of current.missed) rows.push(['位置漏检', focusButton(box.id), '—', box.label, '—', '—']);
    for (const box of current.background) rows.push(['背景／位置误检', '—', focusButton(box.id), box.label, score(box.score), '—']);
    for (const box of current.ignored) rows.push(['不计分', '—', focusButton(box.id), box.label, score(box.score), '—']);
  } else {
    for (const box of result?.kept ?? []) rows.push(['待核对', '—', focusButton(box.id), box.label, score(box.score), '—']);
  }
  if ($('showCandidates').checked) {
    rows.unshift(...(result?.removed ?? []).map(box => [`被 ${box.blocker} 抑制`, '—', focusButton(box.id), box.label, score(box.score), score(box.overlap)]));
  }
  $('candidateCount').textContent = result && $('showCandidates').checked
    ? `阈值以上 ${result.kept.length + result.removed.length} 个候选，抑制 ${result.removed.length} 个` : '';
  table('evidenceTable', ['判定', '人工编号', '模型编号', '类别', '置信度', '交并比'], rows,
    result ? '当前阈值下没有输出框或待核对目标。' : '运行检测后，点击编号可在照片中定位。');
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fileStem = () => state.photo.name.replace(/\.[^.]+$/, '');
const json = (data, name) => download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name);
function csv(heads, rows, name) {
  const escape = value => {
    let content = String(value ?? '');
    if (typeof value === 'string' && /^[\s]*[=+\-@\t\r]/.test(content)) content = `'${content}`;
    return `"${content.replaceAll('"', '""')}"`;
  };
  const content = [heads, ...rows].map(row => row.map(escape).join(',')).join('\r\n');
  download(new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' }), name);
}

const auditHeaders = ['照片', '拍摄条件', '范围', '阈值', '实际目标', '模型框', '正确框', '位置漏检', '重复框', '背景／位置误检', '错分类', '召回率', '精确率', '证据编号'];
function auditRow() {
  const report = result().audit;
  const evidence = [
    ...report.missed.map(box => `${box.id} 漏检`),
    ...report.wrong.map(pair => `${pair.target.id}/${pair.box.id} 错分类`),
    ...report.duplicate.map(pair => `${pair.target.id}/${pair.box.id} 重复`),
    ...report.background.map(box => `${box.id} 误检`),
  ];
  return [state.photo.name, state.photo.data.condition, scopeName($('scope').value), level(threshold()), report.total, report.count, report.correct.length,
    report.missed.length, report.duplicate.length, report.background.length, report.wrong.length, percent(report.recall),
    percent(report.precision), evidence.join('、')];
}

const pairHeaders = ['组号', '照片', '条件', '阈值', '范围', '跟踪编号', '目标状态', '位置漏检数', '错分类数', '目标置信度', '备注'];
const pairRow = row => [row.group, row.photo, conditions[row.condition], level(row.threshold), scopeName(row.scope), row.target,
  row.status, row.missed, row.wrong, score(row.score), row.note];

function pairSummaries() {
  const grouped = new Map();
  for (const row of pairLog.values()) {
    if (!grouped.has(row.group)) grouped.set(row.group, []);
    grouped.get(row.group).push(row);
  }
  return [...grouped].map(([group, entries]) => {
    const base = entries.find(row => row.condition === 'base');
    const changes = entries.filter(row => row.condition !== 'base');
    const comparisons = changes.filter(row => base && row.score != null && base.score != null);
    const delta = comparisons.length ? comparisons.reduce((sum, row) => sum + row.score - base.score, 0) / comparisons.length : null;
    const scores = changes.flatMap(row => row.score == null ? [] : [row.score]);
    const average = scores.length ? scores.reduce((sum, value) => sum + value, 0) / scores.length : null;
    const newMisses = changes.filter(row => row.status === '位置漏检').length;
    return [group, base ? `${base.status} / ${score(base.score)}` : '待录入', changes.length,
      changes.map(row => `${conditions[row.condition]}：${row.missed} 个，Δ ${base ? row.missed - base.missed : '—'}`).join('；'),
      newMisses, score(average), comparisons.length, score(delta)];
  });
}

const summaryHeaders = ['组号', '基准目标状态／置信度', '遮挡照片数', '整图漏检数及相对基准变化', '遮挡图跟踪目标漏检次数', '正确配对的平均置信度', '置信度可比较次数', '目标置信度平均变化'];
function renderLogs() {
  table('auditLog', auditHeaders, [...auditLog.values()], '设置阈值后，点击“记录当前结果”保存一行。');
  table('pairLog', pairHeaders, [...pairLog.values()].map(pairRow), '基准图和遮挡图分别保存，使用相同组号和跟踪编号。');
  table('pairSummary', summaryHeaders, pairSummaries(), '同组有正确配对的基准图与遮挡图时，才计算目标置信度差。');
}

function loadRefs() {
  if (state.photo.refs && !confirm('用课堂参考标注替换当前照片的人工框？')) return;
  setReferences(sampleReferences(state.photo.sample));
  notice('已载入当前样图的参考标注，请逐框复核。');
}

async function runDetection(preview) {
  await detectCurrentPhoto();
  state.preview = preview;
  state.mode = '';
  state.focus = '';
  notice('检测完成。');
}

$('stage').addEventListener('pointerdown', event => {
  if (state.page !== 'annotate' || !state.photo || state.preview || state.busy || event.button !== 0 || state.drag) return;
  const start = position(event);
  state.drag = { start, end: start, pointer: event.pointerId };
  $('stage').setPointerCapture(event.pointerId);
  view(result());
});
window.addEventListener('pointermove', event => {
  if (state.drag?.pointer !== event.pointerId) return;
  state.drag.end = position(event);
  view(result());
});
window.addEventListener('pointercancel', event => {
  if (state.drag?.pointer === event.pointerId) { state.drag = null; render(); }
});
window.addEventListener('blur', () => {
  if (state.drag) { state.drag = null; render(); }
});
window.addEventListener('pointerup', event => {
  if (state.drag?.pointer !== event.pointerId) return;
  const box = rectangle(state.drag.start, position(event));
  state.drag = null;
  if (box.w < 0.007 || box.h < 0.007) { render(); return; }
  if (state.mode === 'compare' && selected()) {
    state.comparison = box;
    state.mode = '';
    render();
  } else if (state.mode === 'redraw' && selected()) updateBox({ ...selected(), ...box });
  else addBox({ ...box, label: $('category').value, ignore: false, note: '' });
});

function chooseSample(id) {
  task(async () => {
    const { blob, name } = await getSample(id);
    await openPhoto(blob, name, id);
  }, '正在打开课堂样图…');
}

$('sample').onchange = () => chooseSample($('sample').value);
$('openPhoto').onclick = () => $('photoFile').click();
$('photoFile').onchange = () => {
  const file = $('photoFile').files[0];
  $('photoFile').value = '';
  if (file) task(() => openPhoto(file, file.name), '正在打开照片…');
};
$('savePhoto').onclick = () => download(state.photo.blob, state.photo.name);
$('selectedBox').onchange = () => {
  state.selected = $('selectedBox').value;
  state.mode = '';
  state.comparison = null;
  if (state.selected) state.preview = false;
  refreshEditor();
  render();
};
$('editBox').onclick = () => {
  const id = $('boxId').value.trim();
  if (!/^[A-Za-z0-9_-]{1,16}$/.test(id) || (id !== state.selected && refs().some(box => box.id === id))) {
    notice('编号请使用 1–16 位字母、数字、短横线或下划线，同一张图不得重复。', true);
    return;
  }
  updateBox({ ...selected(), id, label: $('boxLabel').value, note: $('boxNote').value.trim(), ignore: $('boxIgnore').checked });
  notice('已保存框信息。');
};
$('redraw').onclick = () => enterDrawing('redraw');
$('compareBox').onclick = () => enterDrawing('compare');
$('clearComparison').onclick = () => { state.comparison = null; render(); };
$('copyBox').onclick = () => addBox({ ...selected(), x: Math.min(selected().x + 0.01, 1 - selected().w), note: '复制的框' });
$('deleteBox').onclick = () => setReferences(refs().filter(box => box.id !== state.selected));
$('loadRefs').onclick = $('useRefs').onclick = loadRefs;
$('sixExercise').onclick = () => {
  state.exercise = state.exercise ? null : sampleReferences('base');
  state.selected = '';
  state.mode = '';
  state.comparison = null;
  state.preview = false;
  refreshEditor();
  render();
};
$('exportRefs').onclick = () => {
  if (!refs().length) { notice('请先在照片上画框。', true); return; }
  json({ version: 1, photo: metadata(state.photo), boxes: refs(), exercise: !!state.exercise },
    `${fileStem()}-${state.exercise ? '练习框' : '人工标注'}.json`);
  notice('标注已导出。课堂核对请使用共识标注。');
};
document.querySelectorAll('[data-import]').forEach(button => { button.onclick = () => $('annotationFile').click(); });
$('annotationFile').onchange = () => {
  const file = $('annotationFile').files[0];
  $('annotationFile').value = '';
  if (!file) return;
  task(async () => {
    const data = JSON.parse(await file.text());
    if (data.exercise) throw new Error('这是六框练习文件。请导入正式共识标注。');
    const imported = readAnnotation(data, state.photo);
    $('referenceMode').value = 'manual';
    setReferences(imported);
    notice('已导入人工标注。');
  }, '正在导入标注…');
};
$('classify').onclick = () => task(async () => {
  state.classification = await classify($('photo'));
  notice();
}, '正在运行整图分类…');
$('previewDetect').onclick = () => task(() => runDetection(true), '正在加载或运行检测模型…');
$('runDetect').onclick = () => task(() => runDetection(false), '正在加载或运行检测模型…');
$('runPair').onclick = () => task(runGuidedPair, '正在检测两张图，请稍等…');
$('pairTarget').onchange = () => { state.guidedPair = null; render(); };
$('pairTeacher').oninput = () => { updateVisibility(); render(); };
$('auditTools').ontoggle = render;
for (const id of ['scope', 'threshold', 'showCandidates', 'showRefs', 'referenceMode', 'category']) $(id).oninput = render;
document.querySelectorAll('[data-threshold]').forEach(button => {
  button.onclick = () => { $('threshold').value = button.dataset.threshold; render(); };
});
$('recordAudit').onclick = () => {
  auditLog.set(JSON.stringify([state.photo.key, $('scope').value, threshold()]), auditRow());
  renderLogs();
  syncButtons();
  notice('已记录当前照片和阈值。再次记录同一组合会更新该行。');
};
$('auditCondition').oninput = () => {
  if (state.photo) state.photo.data.condition = $('auditCondition').value.trim();
};
$('auditCSV').onclick = () => csv(auditHeaders, [...auditLog.values()], '果盘-检测核对.csv');
$('exportEvidence').onclick = () => json({ photo: metadata(state.photo), model: 'SSDLite MobileNetV2 COCO', scope: $('scope').value,
  threshold: threshold(), nmsIoU: 0.5, candidates: state.photo.predictions, references: activeReferences(), result: result() }, `${fileStem()}-检测证据.json`);
$('pairForm').onsubmit = event => {
  event.preventDefault();
  const current = result()?.audit;
  if (!current) return;
  const group = $('groupId').value.trim();
  const target = $('targetId').value.trim();
  const condition = $('condition').value;
  const scope = $('scope').value;
  const passage = [...pairLog.values()].filter(row => row.group === group);
  if (!group || !/^[A-Za-z0-9_-]{1,16}$/.test(target)) {
    notice('请填写组号和有效的跟踪目标编号。', true);
    return;
  }
  if (passage.some(row => row.target !== target || row.threshold !== threshold() || row.scope !== scope)) {
    notice('同组的目标编号、阈值与核对范围须相同。改变条件设置时请使用新组号。', true);
    return;
  }
  if (passage.some(row => row.condition !== condition && row.key === state.photo.key)) {
    notice('同组的不同遮挡条件必须使用不同照片。', true);
    return;
  }
  const ref = state.photo.refs.find(box => box.id === target && inScope(box, scope));
  const invisible = $('invisible').checked;
  if (invisible ? condition === 'base' || (ref && !ref.ignore) : !ref || ref.ignore) {
    notice('可见目标应有同编号的计分人工框。完全不可见只用于遮挡图，请移除该目标的计分框。', true);
    return;
  }
  const matched = current.correct.find(pair => pair.target.id === target);
  const status = invisible ? '完全不可见' : matched ? '正确' : current.missed.some(box => box.id === target) ? '位置漏检' : '错分类';
  const note = $('pairNote').value.trim();
  if ((invisible || condition === 'extra') && !note) {
    notice('请补写完全不可见的情况或自定遮挡条件。', true);
    return;
  }
  const key = JSON.stringify([group, condition]);
  pairLog.set(key, { key: state.photo.key, group, photo: state.photo.name, condition, target, scope, threshold: threshold(),
    missed: current.missed.length, wrong: current.wrong.length, score: matched?.box.score, status, note });
  renderLogs();
  syncButtons();
  notice(`已保存 ${group} 的${conditions[condition]}记录。再次保存将更新该条件。`);
};
$('pairCSV').onclick = () => {
  csv([...pairHeaders, ...summaryHeaders.slice(1)], [...pairLog.values()].map(row => {
    const summary = pairSummaries().find(entry => entry[0] === row.group);
    return [...pairRow(row), ...summary.slice(1)];
  }), '果盘-遮挡对照.csv');
};

window.addEventListener('hashchange', selectPage);
renderLogs();
selectPage();
chooseSample('three');
