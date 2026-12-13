const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const project = require('./project.cjs');
const { assertArtifactFile } = require('./run-selection.cjs');

const delays = [50, 100, 200, 400];
const sleeper = new Int32Array(new SharedArrayBuffer(4));

function checkDestination(path) {
  project.assertArtifactPath(path, false);
  if (fs.lstatSync(path, { throwIfNoEntry: false })) assertArtifactFile(path);
}

// Only mutable gate checkpoints, independent summaries and the latest pointer.
function replaceJson(path, value) {
  checkDestination(path);
  const data = JSON.stringify(value, null, 2) + '\n';
  const temporary = path + '.' + randomUUID() + '.tmp';
  const fd = fs.openSync(temporary, 'wx');
  try {
    try {
      fs.writeFileSync(fd, data);
    } catch (error) {
      try { fs.closeSync(fd); } catch { /* Keep the write failure. */ }
      throw error;
    }
    fs.closeSync(fd);
    for (let attempt = 0; ; attempt++) {
      checkDestination(path);
      assertArtifactFile(temporary);
      try {
        fs.renameSync(temporary, path);
        return;
      } catch (error) {
        if (process.platform !== 'win32' || !['EBUSY', 'EPERM'].includes(error.code) || attempt >= delays.length) throw error;
        Atomics.wait(sleeper, 0, 0, delays[attempt]);
      }
    }
  } catch (error) {
    try { fs.unlinkSync(temporary); } catch { /* A locked sibling may remain. Never mask the primary error. */ }
    throw error;
  }
}

module.exports = { replaceJson };
