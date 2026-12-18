// backend/src/lecture-package-worker.js
// Kiểm tra và giải nén gói bài giảng trong luồng riêng: gói lớn mất vài giây, không được làm treo máy chủ.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

if (!isMainThread) {
  const AdmZip = require('adm-zip');
  const { validatePackage, writePackage } = require('./lecture-package-validator');
  const { zipPath, targetDir } = workerData;
  let out;
  try {
    // Kiểm tra và ghi cùng một dữ liệu trong bộ nhớ; không đạt thì không ghi tệp nào
    const { ok, format, issues, files } = validatePackage(new AdmZip(zipPath));
    out = { ok, format, issues, count: files.length };
    if (ok && targetDir) {
      try {
        require('fs').mkdirSync(targetDir, { recursive: true });
        writePackage(files, targetDir);
      } catch (e) {
        out.writeError = e.message;
      }
    }
  } catch (e) {
    // Không đọc/kiểm tra được thì coi như không đạt
    out = { ok: false, format: null, issues: [{ file: '(gói)', reason: `Không kiểm tra được tệp ZIP: ${e.message}` }] };
  }
  parentPort.postMessage(out);
}

/** @returns {Promise<{ok:boolean, format:string|null, issues:{file:string,reason:string}[]}>} */
function checkPackageFile(zipPath) {
  const perfTrace = require('./perf-trace'); // chỉ nạp ở luồng chính
  return perfTrace.step('Kiểm tra gói bài giảng (luồng riêng)', () => runWorker(zipPath),
    (r) => ({ 'Đạt': r.ok ? 'Có' : 'Không', 'Định dạng': r.format || '(không rõ)', 'Số lỗi': r.issues.length }));
}

/** Kiểm tra lại rồi giải nén vào targetDir (chỉ ghi khi gói đạt) */
function extractPackageFile(zipPath, targetDir) {
  const perfTrace = require('./perf-trace');
  return perfTrace.step('Kiểm tra và giải nén gói bài giảng (luồng riêng)', () => runWorker(zipPath, targetDir),
    (r) => ({ 'Đạt': r.ok ? 'Có' : 'Không', 'Số tệp trong gói': r.count || 0 }));
}

function runWorker(zipPath, targetDir) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, {
      workerData: { zipPath, targetDir },
      resourceLimits: { maxOldGenerationSizeMb: 1024 },
    });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`Tiến trình kiểm tra gói dừng bất thường (mã ${code})`)));
  });
}

module.exports = { checkPackageFile, extractPackageFile };
