/* 在后台线程里训练 RBF 核 SVM，避免主界面卡住。
   训练前先把每个特征维度标准化（减去均值、除以标准差），
   并按特征维数自动定 gamma，避免照片一多、数值一放大就把核函数压成 0。 */
importScripts('../vendor/libsvm.js');

let SVM = null;
let model = null;
let mean = null;
let scale = null;

const ready = (async () => {
  if (!self.libsvm) throw new Error('SVM 库没有加载成功。');
  SVM = await self.libsvm;
  return SVM;
})();

function fitScaling(samples) {
  const n = samples.length;
  const d = samples[0].length;
  mean = new Float64Array(d);
  scale = new Float64Array(d);
  for (let j = 0; j < d; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += samples[i][j];
    mean[j] = sum / n;
  }
  for (let j = 0; j < d; j++) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const t = samples[i][j] - mean[j];
      v += t * t;
    }
    v /= n;
    scale[j] = Math.sqrt(v) > 1e-8 ? Math.sqrt(v) : 1;
  }
}

function scaled(x) {
  const out = new Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = (x[i] - mean[i]) / scale[i];
  return out;
}

self.onmessage = async (event) => {
  const msg = event.data || {};

  try {
    if (msg.type === 'train') {
      const Lib = await ready;
      post({ type: 'stage', text: '正在整理照片数字…' });

      const raw = msg.samples.map((f) => Array.from(f));
      fitScaling(raw);
      const samples = raw.map(scaled);
      const labels = msg.labels;
      const dim = raw[0].length;

      post({ type: 'stage', text: `正在训练 SVM（${samples.length} 张照片，${msg.classCount} 个类别）…` });

      const trained = new Lib({
        kernel: Lib.KERNEL_TYPES.RBF,
        type: Lib.SVM_TYPES.C_SVC,
        gamma: 1 / dim,
        cost: 10,
        probabilityEstimates: true,
        quiet: true
      });
      trained.train(samples, labels);

      model = trained;
      post({
        type: 'trained',
        count: samples.length,
        labels: typeof model.getLabels === 'function' ? model.getLabels() : labels.slice()
      });
      return;
    }

    if (msg.type === 'predict') {
      if (!model) throw new Error('模型还没有训练。');
      const x = scaled(Array.from(msg.features));
      try {
        const res = model.predictOneProbability(x);
        post({
          type: 'predicted',
          requestId: msg.requestId,
          prediction: Number(res.prediction),
          estimates: res.estimates.map((e) => ({ label: Number(e.label), probability: e.probability }))
        });
      } catch (err) {
        const label = model.predictOne(x);
        post({ type: 'predicted', requestId: msg.requestId, prediction: Number(label) });
      }
      return;
    }

    if (msg.type === 'reset') {
      model = null;
      mean = null;
      scale = null;
      post({ type: 'reset-done' });
    }
  } catch (err) {
    post({ type: 'error', message: (err && err.message) ? err.message : String(err) });
  }
};

function post(payload) {
  self.postMessage(payload);
}
