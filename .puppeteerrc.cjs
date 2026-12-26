/** @type {import("puppeteer").Configuration} */
module.exports = {
  skipDownload: true,
  chrome: {
    skipDownload: true,
  },
  'chrome-headless-shell': {
    skipDownload: true,
  },
  firefox: {
    skipDownload: true,
  },
};
