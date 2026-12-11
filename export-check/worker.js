// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Duck Initiative

// Counts off the page's thread, so a big file doesn't freeze it.
import { countFiles } from './count-file.js';

self.onmessage = (event) => {
  try {
    self.postMessage({ ok: true, result: countFiles(event.data.files) });
  } catch (error) {
    self.postMessage({ ok: false, message: error.message });
  }
};
