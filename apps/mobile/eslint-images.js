/**
 * An image is shown by one of two components: `RemotePhoto`, read through a
 * signed link, or `TakenPhoto`, just taken on this phone. Nothing else imports
 * what draws one, however it is written. Held by `src/test/guards/images.spec.ts`.
 */
const ONE_OF_TWO = 'An image is shown by RemotePhoto (a signed link) or TakenPhoto (just taken, on the phone).';
const DRAWERS = 'expo-image|react-native';

module.exports = {
  ways: ['src/shared/ui/remote-photo.tsx', 'src/shared/ui/taken-photo.tsx'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        paths: [
          { name: 'expo-image', message: ONE_OF_TWO },
          // `import * as` is refused with them: it would give both.
          { name: 'react-native', importNames: ['Image', 'ImageBackground', 'default'], message: ONE_OF_TWO },
        ],
        patterns: [{ group: ['expo-image/*', 'react-native/Libraries/Image/*'], message: ONE_OF_TWO }],
      },
    ],
    'no-restricted-syntax': [
      'error',
      { selector: `ImportExpression[source.value=/^(${DRAWERS})$/]`, message: ONE_OF_TWO },
      { selector: `CallExpression[callee.name='require'][arguments.0.value=/^(${DRAWERS})$/]`, message: ONE_OF_TWO },
      // `Animated.Image`, which needs no import of its own.
      { selector: "MemberExpression[property.name=/^Image(Background)?$/], MemberExpression[property.value=/^Image(Background)?$/], JSXMemberExpression[property.name=/^Image(Background)?$/]", message: ONE_OF_TWO },
    ],
  },
};
