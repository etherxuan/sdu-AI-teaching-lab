export const classroomSamples = {
  three: { name: '三果果盘', file: 'fruit-three.jpg', fruits: [
    ['苹果', 138, 197, 356, 427, '左边'], ['橙子', 393, 219, 614, 443, '中间'], ['苹果', 652, 209, 873, 437, '右边'],
  ] },
  four: { name: '四果果盘', file: 'fruit-four.jpg', fruits: [
    ['苹果', 229, 84, 464, 317, '左上'], ['橙子', 514, 78, 744, 317, '右上'],
    ['橙子', 229, 338, 472, 586, '左下'], ['苹果', 520, 322, 759, 567, '右下'],
  ] },
  base: { name: '六果果盘', file: 'fruit.jpg', fruits: [
    ['苹果', 129, 106, 331, 307, '左上'], ['橙子', 398, 106, 595, 309, '上排中间'], ['苹果', 660, 103, 863, 308, '右上'],
    ['橙子', 131, 339, 337, 545, '左下'], ['苹果', 399, 342, 600, 551, '下排中间'], ['橙子', 669, 346, 876, 552, '右下'],
  ] },
};

const maskedSamples = {
  'orange-quarter': { name: 'P02-F02-约四分之一', target: 1, hiddenY: 172 },
  'orange-half': { name: 'P03-F02-约一半', target: 1, hiddenY: 206 },
  'apple-quarter': { name: 'P04-F05-约四分之一', target: 4, hiddenY: 412 },
  'apple-half': { name: 'P05-F05-约一半', target: 4, hiddenY: 445 },
};

export const sampleCondition = id => maskedSamples[id]?.name ?? (classroomSamples[id] ? '课堂样图 · 无遮挡' : '');
export const maskColor = '#b8ad9d';

const originals = new Map();

export function paintMask(image, mask) {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth || image.width;
  canvas.height = image.naturalHeight || image.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  ctx.fillStyle = maskColor;
  ctx.fillRect(Math.round(mask.x * canvas.width), Math.round(mask.y * canvas.height),
    Math.round(mask.w * canvas.width), Math.round(mask.h * canvas.height));
  return canvas;
}

export function maskFor(target, bottom = target.y + target.h / 2) {
  const x = Math.max(0, target.x - 0.014);
  const y = Math.max(0, target.y - 18 / 667);
  const right = Math.min(1, target.x + target.w + 0.014);
  return { x, y, w: right - x, h: bottom - y };
}

export async function getSample(id) {
  const masked = maskedSamples[id];
  const source = masked ? classroomSamples.base : classroomSamples[id];
  if (!source) throw new Error('找不到这张课堂样图。');
  if (!originals.has(source.file)) {
    originals.set(source.file, fetch(`./assets/junior/${source.file}`).then(response => {
      if (!response.ok) throw new Error('课堂样图加载失败，请重新选择。');
      return response.blob();
    }).catch(error => { originals.delete(source.file); throw error; }));
  }
  const fruit = await originals.get(source.file);
  if (!masked) return { blob: fruit, name: `${source.name}.jpg` };

  const image = await createImageBitmap(fruit);
  const canvas = paintMask(image, maskFor(sampleReferences('base')[masked.target], masked.hiddenY / 667));
  image.close();
  return { blob: await new Promise(resolve => canvas.toBlob(resolve, 'image/png')), name: `${masked.name}.png` };
}

export function sampleReferences(id) {
  const masked = maskedSamples[id];
  const source = masked ? classroomSamples.base : classroomSamples[id];
  if (!source) return [];
  return source.fruits.map(([label, left, top, right, bottom, position], index) => {
    const covered = masked?.target === index;
    const y = covered ? masked.hiddenY : top;
    return { id: `F0${index + 1}`, label, position, x: left / 1000, y: y / 667, w: (right - left) / 1000,
      h: (bottom - y) / 667, ignore: false, note: covered ? '按遮挡后可见范围标注' : '' };
  });
}
