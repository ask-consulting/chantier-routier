const { withMainActivity } = require('expo/config-plugins');

/**
 * Android 13 and later: the list of recent apps shows Chantia without a picture
 * of its screen (docs/20 §4). The person's own screenshots stay possible —
 * unlike FLAG_SECURE, which would forbid both. Before Android 13 the system
 * offers nothing between the two: nothing is done there.
 */
const ANCHOR = /^([ \t]*)super\.onCreate\(.*\)[ \t]*$/m;
const CALL = 'setRecentsScreenshotEnabled(false)';

function coverRecents(source) {
  if (source.includes(CALL)) {
    return source;
  }
  if (!ANCHOR.test(source)) {
    // The template changed: the build stops, rather than leaving the picture without a word.
    throw new Error('with-recents-cover: no super.onCreate(…) in MainActivity');
  }
  return source.replace(ANCHOR, (line, indent) =>
    [line, `${indent}if (android.os.Build.VERSION.SDK_INT >= 33) {`, `${indent}  ${CALL}`, `${indent}}`].join('\n'),
  );
}

module.exports = (config) =>
  withMainActivity(config, (current) => {
    current.modResults.contents = coverRecents(current.modResults.contents);
    return current;
  });
module.exports.coverRecents = coverRecents;
