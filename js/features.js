/* 把照片变成模型能读的数字：
   1) 缩到 16×16 的彩色小图（保留大致的形状与明暗）；
   2) 统计整张图的颜色分布（色相 12 格 + 色相×饱和度 6×3 格）。
   两部分合起来，既看“长什么样”，也看“是什么颜色”。 */
(function (global) {
  'use strict';

  const SIZE = 16;        // 彩色小图边长
  const WORK = 256;       // 中间画布
  const THUMB = 160;      // 缩略图边长
  const HUE_SIZE = 64;    // 颜色分布的取样边长
  const HUE_BINS = 12;
  const HUE_BINS2 = 6;
  const SAT_BINS = 3;
  const FEATURE_LEN = SIZE * SIZE * 3 + HUE_BINS + HUE_BINS2 * SAT_BINS;

  async function decode(blob) {
    if (global.createImageBitmap) {
      try {
        return await createImageBitmap(blob, { imageOrientation: 'from-image' });
      } catch (e) {
        try {
          return await createImageBitmap(blob);
        } catch (e2) { /* 继续用 Image 兜底 */ }
      }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('这张图片读不出来，换一张试试。')); };
      img.src = url;
    });
  }

  function makeCanvas(size) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    return canvas;
  }

  /* 把一个像素转成色相（0—1）、饱和度（0—1）、明度（0—1） */
  function rgb2hsv(r, g, b) {
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const d = mx - mn;
    let h = 0;
    if (d > 1e-6) {
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
      if (h < 0) h += 1;
    }
    const s = mx > 1e-6 ? d / mx : 0;
    return [h, s, mx];
  }

  async function extract(blob, options) {
    const opts = options || {};
    const source = await decode(blob);
    const width = source.width || source.naturalWidth;
    const height = source.height || source.naturalHeight;
    if (!width || !height) throw new Error('这张图片没有有效的画面。');

    const side = Math.min(width, height);
    const sx = (width - side) / 2;
    const sy = (height - side) / 2;

    const work = makeCanvas(WORK);
    work.getContext('2d').drawImage(source, sx, sy, side, side, 0, 0, WORK, WORK);

    let features = null;
    let kind = null;

    // 优先用预训练的 MobileNetV2 提取特征（认得出“形状+纹理”，比手写特征稳得多）
    if (global.Embed && global.Embed.available()) {
      try {
        const deep = await global.Embed.extract(blob);
        features = deep.features;
        kind = deep.kind;
      } catch (err) {
        features = null;   // 网络或模型加载失败时，退回内置特征
      }
    }

    if (!features) {
      features = new Float32Array(FEATURE_LEN);
      kind = 'hand-798';
      let at = 0;

      // 1) 16×16 彩色小图
      const small = makeCanvas(SIZE);
      const smallCtx = small.getContext('2d', { willReadFrequently: true });
      smallCtx.drawImage(work, 0, 0, SIZE, SIZE);
      const data = smallCtx.getImageData(0, 0, SIZE, SIZE).data;
      for (let i = 0; i < data.length; i += 4) {
        features[at++] = data[i] / 255;
        features[at++] = data[i + 1] / 255;
        features[at++] = data[i + 2] / 255;
      }

    // 2) 颜色分布
    const hc = makeCanvas(HUE_SIZE);
    const hctx = hc.getContext('2d', { willReadFrequently: true });
    hctx.drawImage(work, 0, 0, HUE_SIZE, HUE_SIZE);
    const hp = hctx.getImageData(0, 0, HUE_SIZE, HUE_SIZE).data;
    const hueHist = new Float32Array(HUE_BINS);
    const hsHist = new Float32Array(HUE_BINS2 * SAT_BINS);
    for (let i = 0; i < hp.length; i += 4) {
      const hsv = rgb2hsv(hp[i] / 255, hp[i + 1] / 255, hp[i + 2] / 255);
      const h = hsv[0];
      const s = hsv[1];
      const v = hsv[2];
      if (s <= 0.15 || v <= 0.15) continue;   // 灰色、白底不计入颜色分布
      const hi = Math.min(HUE_BINS - 1, Math.floor(h * HUE_BINS));
      hueHist[hi] += s;
      const hi2 = Math.min(HUE_BINS2 - 1, Math.floor(h * HUE_BINS2));
      const si2 = Math.min(SAT_BINS - 1, Math.floor(s * SAT_BINS));
      hsHist[hi2 * SAT_BINS + si2] += 1;
    }
    let sum = 0;
    for (let i = 0; i < hueHist.length; i++) sum += hueHist[i];
    if (sum > 1e-6) {
      for (let i = 0; i < hueHist.length; i++) features[at++] = hueHist[i] / sum;
    } else {
      for (let i = 0; i < hueHist.length; i++) features[at++] = 1 / HUE_BINS;
    }
    let sum2 = 0;
    for (let i = 0; i < hsHist.length; i++) sum2 += hsHist[i];
    if (sum2 > 1e-6) {
      for (let i = 0; i < hsHist.length; i++) features[at++] = hsHist[i] / sum2;
    } else {
      for (let i = 0; i < hsHist.length; i++) features[at++] = 1 / hsHist.length;
    }
    }

    let thumb = null;
    if (opts.thumb !== false) {
      const tc = makeCanvas(THUMB);
      tc.getContext('2d').drawImage(work, 0, 0, THUMB, THUMB);
      thumb = tc.toDataURL('image/jpeg', 0.8);
    }

    if (source.close) source.close();
    return { features, thumb, width, height, kind };
  }

  global.Features = { extract, SIZE, FEATURE_LEN };
})(window);
