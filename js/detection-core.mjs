export const IOU_LIMIT = 0.5;

export function iou(a, b) {
  const width = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const intersection = width * height;
  return intersection / (a.w * a.h + b.w * b.h - intersection) || 0;
}

export function suppress(candidates, threshold) {
  const kept = [];
  const removed = [];
  const eligible = candidates.filter(box => box.score >= threshold).sort((a, b) => b.score - a.score);
  for (const box of eligible) {
    const blocker = kept.find(best => best.label === box.label && iou(best, box) >= IOU_LIMIT);
    if (blocker) removed.push({ ...box, blocker: blocker.id, overlap: iou(blocker, box) });
    else kept.push(box);
  }
  return { kept, removed };
}

// Find the largest one-to-one pairing. Higher-scoring detections try the
// closest eligible reference first, and can move an earlier pair if needed.
function match(references, detections, eligible) {
  const assigned = new Map();
  const options = detections.map(box => references.map(target => ({ target, overlap: iou(box, target) }))
    .filter(({ target, overlap }) => overlap >= IOU_LIMIT && eligible(target, box))
    .sort((a, b) => b.overlap - a.overlap));

  function place(index, visited) {
    for (const { target } of options[index]) {
      if (visited.has(target.id)) continue;
      visited.add(target.id);
      if (!assigned.has(target.id) || place(assigned.get(target.id), visited)) {
        assigned.set(target.id, index);
        return true;
      }
    }
    return false;
  }

  detections.forEach((box, index) => place(index, new Set()));
  return references.filter(target => assigned.has(target.id)).map(target => {
    const box = detections[assigned.get(target.id)];
    return { target, box, overlap: iou(target, box) };
  });
}

export function audit(annotations, predictions) {
  const references = annotations.filter(target => !target.ignore);
  const excluded = annotations.filter(target => target.ignore);
  const detections = [...predictions].sort((a, b) => b.score - a.score);
  const correct = match(references, detections, (target, box) => target.label === box.label);
  const takenTargets = new Set(correct.map(pair => pair.target.id));
  const takenBoxes = new Set(correct.map(pair => pair.box.id));
  const wrong = match(references.filter(target => !takenTargets.has(target.id)),
    detections.filter(box => !takenBoxes.has(box.id)), () => true);
  for (const pair of wrong) {
    takenTargets.add(pair.target.id);
    takenBoxes.add(pair.box.id);
  }

  const missed = references.filter(target => !takenTargets.has(target.id));
  const duplicate = [];
  const background = [];
  const ignored = [];
  for (const box of detections.filter(box => !takenBoxes.has(box.id))) {
    const nearest = references.map(target => ({ target, overlap: iou(target, box) }))
      .sort((a, b) => b.overlap - a.overlap)[0];
    if (nearest?.overlap >= IOU_LIMIT) duplicate.push({ box, ...nearest });
    else if (excluded.some(target => iou(target, box) >= IOU_LIMIT)) ignored.push(box);
    else background.push(box);
  }

  const total = references.length;
  const count = detections.length - ignored.length;
  return { total, count, correct, wrong, missed, duplicate, background, ignored,
    recall: total ? correct.length / total : null,
    precision: count ? correct.length / count : null };
}

export function readAnnotation(data, photo) {
  if (data?.version !== 1 || data.photo?.key !== photo.key ||
      data.photo.width !== photo.width || data.photo.height !== photo.height || !Array.isArray(data.boxes)) {
    throw new Error('标注格式有误，或与当前照片不一致。请先打开制作这份标注时使用的同一张图。');
  }
  const ids = new Set();
  return data.boxes.map(box => {
    if (!box || !/^[A-Za-z0-9_-]{1,16}$/.test(box.id) || ids.has(box.id) ||
        typeof box.label !== 'string' || !box.label.trim() || box.label.length > 30 ||
        ![box.x, box.y, box.w, box.h].every(Number.isFinite) ||
        box.x < 0 || box.y < 0 || box.w <= 0 || box.h <= 0 ||
        box.x + box.w > 1.000001 || box.y + box.h > 1.000001) {
      throw new Error('标注中有无效坐标、类别或重复编号。');
    }
    ids.add(box.id);
    const { id, label, x, y, w, h } = box;
    return { id, label: label.trim(), x, y, w, h, ignore: box.ignore === true,
      note: typeof box.note === 'string' ? box.note.slice(0, 120) : '' };
  });
}
