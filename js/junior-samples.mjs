const FRUIT = [
  ['苹果', 129, 106, 331, 307], ['橙子', 398, 106, 595, 309], ['苹果', 660, 103, 863, 308],
  ['橙子', 131, 339, 337, 545], ['苹果', 399, 342, 600, 551], ['橙子', 669, 346, 876, 552],
];

const SAMPLES = {
  base: { name: 'P01-六果果盘.jpg' },
  'orange-quarter': { name: 'P02-F02-约四分之一.png', target: 1, hiddenY: 172 },
  'orange-half': { name: 'P03-F02-约一半.png', target: 1, hiddenY: 206 },
  'apple-quarter': { name: 'P04-F05-约四分之一.png', target: 4, hiddenY: 412 },
  'apple-half': { name: 'P05-F05-约一半.png', target: 4, hiddenY: 445 },
};

export const sampleCondition = id => ({
  base: '课堂样图 · 无遮挡',
  'orange-quarter': 'F02 · 约四分之一遮挡',
  'orange-half': 'F02 · 约一半遮挡',
  'apple-quarter': 'F05 · 约四分之一遮挡',
  'apple-half': 'F05 · 约一半遮挡',
}[id] ?? '');

let original;
export async function getSample(id) {
  const sample = SAMPLES[id];
  original ??= fetch('./assets/junior/fruit.jpg').then(response => {
    if (!response.ok) throw new Error('课堂样图加载失败。请重新选择样图。');
    return response.blob();
  }).catch(error => { original = null; throw error; });
  const fruit = await original;
  if (sample.target === undefined) return { blob: fruit, name: sample.name };

  const image = await createImageBitmap(fruit);
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  image.close();
  const [, left, top, right] = FRUIT[sample.target];
  ctx.fillStyle = '#b8ad9d';
  ctx.fillRect(left - 14, top - 18, right - left + 28, sample.hiddenY - top + 18);
  return { blob: await new Promise(resolve => canvas.toBlob(resolve, 'image/png')), name: sample.name };
}

export function sampleReferences(id) {
  const sample = SAMPLES[id];
  return FRUIT.map(([label, left, top, right, bottom], index) => {
    const masked = sample.target === index;
    const y = masked ? sample.hiddenY : top;
    return { id: `F0${index + 1}`, label, x: left / 1000, y: y / 667, w: (right - left) / 1000,
      h: (bottom - y) / 667, ignore: false, note: masked ? '按遮挡后可见范围标注' : '' };
  });
}
