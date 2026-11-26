const MODELS = './assets/model/';
const FRUIT = new Set(['苹果', '橙子']);
// COCO category IDs are one-based and have reserved gaps.
const LABELS = new Map([
  [1, '人'], [2, '自行车'], [3, '汽车'], [4, '摩托车'], [5, '飞机'], [6, '公共汽车'],
  [7, '火车'], [8, '卡车'], [9, '船'], [10, '交通灯'], [11, '消防栓'], [13, '停车标志'],
  [14, '停车计时器'], [15, '长凳'], [16, '鸟'], [17, '猫'], [18, '狗'], [19, '马'],
  [20, '羊'], [21, '牛'], [22, '大象'], [23, '熊'], [24, '斑马'], [25, '长颈鹿'],
  [27, '背包'], [28, '伞'], [31, '手提包'], [32, '领带'], [33, '行李箱'], [34, '飞盘'],
  [35, '双板滑雪板'], [36, '单板滑雪板'], [37, '球'], [38, '风筝'], [39, '棒球棒'],
  [40, '棒球手套'], [41, '滑板'], [42, '冲浪板'], [43, '网球拍'], [44, '瓶子'],
  [46, '高脚杯'], [47, '杯子'], [48, '叉子'], [49, '刀'], [50, '勺子'], [51, '碗'],
  [52, '香蕉'], [53, '苹果'], [54, '三明治'], [55, '橙子'], [56, '西兰花'],
  [57, '胡萝卜'], [58, '热狗'], [59, '披萨'], [60, '甜甜圈'], [61, '蛋糕'], [62, '椅子'],
  [63, '沙发'], [64, '盆栽'], [65, '床'], [67, '餐桌'], [70, '马桶'], [72, '电视'],
  [73, '笔记本电脑'], [74, '鼠标'], [75, '遥控器'], [76, '键盘'], [77, '手机'],
  [78, '微波炉'], [79, '烤箱'], [80, '烤面包机'], [81, '水槽'], [82, '冰箱'],
  [84, '书'], [85, '钟'], [86, '花瓶'], [87, '剪刀'], [88, '泰迪熊'], [89, '吹风机'], [90, '牙刷'],
]);

export const classNames = [...FRUIT, ...[...LABELS.values()].filter(label => !FRUIT.has(label))];
export const inScope = (box, scope) => scope === 'all' || FRUIT.has(box.label);

let detector;
let classifier;

function modelImage(image, size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, size, size);
  return canvas;
}

export async function classify(image) {
  classifier ??= mobilenet.load({ version: 2, alpha: 1,
    modelUrl: `${MODELS}mobilenet_v2/model.json`, inputRange: [0, 1] }).catch(error => {
    classifier = null;
    throw error;
  });
  return (await classifier).classify(modelImage(image, 224), 3);
}

const clip = value => Math.max(0, Math.min(1, value));

export async function detect(image) {
  detector ??= tf.loadGraphModel(`${MODELS}ssdlite_mobilenet_v2/model.json`).catch(error => {
    detector = null;
    throw error;
  });
  const model = await detector;
  const pixels = modelImage(image, 300);
  const input = tf.tidy(() => tf.browser.fromPixels(pixels).expandDims());
  let output;
  try {
    output = await model.executeAsync(input);
    const scores = output.find(tensor => tensor.shape.length === 3 && tensor.shape[2] === 90);
    const boxes = output.find(tensor => tensor.shape.length === 4 && tensor.shape[3] === 4);
    if (!scores || !boxes) throw new Error('检测模型输出格式不符合预期。');
    const [values, coordinates] = await Promise.all([scores.data(), boxes.data()]);
    const candidates = [];
    for (let i = 0; i < scores.shape[1]; i++) {
      let label;
      let score = 0;
      for (const [id, name] of LABELS) {
        const confidence = values[i * 90 + id - 1];
        if (confidence > score) {
          label = name;
          score = confidence;
        }
      }
      if (score < 0.1) continue;
      const [top, left, bottom, right] = coordinates.subarray(i * 4, i * 4 + 4);
      const x = clip(left);
      const y = clip(top);
      const w = clip(right) - x;
      const h = clip(bottom) - y;
      if (w > 0 && h > 0) candidates.push({ id: `D${i + 1}`, label, score, x, y, w, h });
    }
    return candidates;
  } finally {
    input.dispose();
    if (output) tf.dispose(output);
  }
}
