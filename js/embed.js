/* 用浏览器里预训练好的 MobileNetV2 提取照片特征（1280 个数字）。
   模型通过 CDN 加载；如果加载失败（例如离线），Features 会自动退回内置的简易特征。 */
(function (global) {
  'use strict';

  const VERSION = 'mobilenet-v2-1280';
  let modelPromise = null;
  let failed = false;

  function available() {
    return !failed && typeof global.mobilenet !== 'undefined' && typeof global.tf !== 'undefined';
  }

  function load() {
    if (!available()) return Promise.reject(new Error('识别模型没有加载。'));
    if (!modelPromise) {
      modelPromise = global.mobilenet.load({ version: 2, alpha: 1.0 }).catch((err) => {
        failed = true;
        modelPromise = null;
        throw err;
      });
    }
    return modelPromise;
  }

  async function extract(blob) {
    const model = await load();
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = 224;
    canvas.height = 224;
    const ctx = canvas.getContext('2d');
    const side = Math.min(bmp.width, bmp.height);
    ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 224, 224);
    if (bmp.close) bmp.close();

    const tensor = model.infer(canvas, true);   // [1, 1280] 特征向量
    const data = await tensor.data();
    tensor.dispose();

    let norm = 0;
    for (let i = 0; i < data.length; i++) norm += data[i] * data[i];
    norm = Math.sqrt(norm) || 1;
    const features = new Float32Array(data.length);
    for (let i = 0; i < data.length; i++) features[i] = data[i] / norm;

    return { features, kind: VERSION };
  }

  global.Embed = { load, extract, available, VERSION };
})(window);
