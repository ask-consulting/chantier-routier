import { render } from '@testing-library/react-native';
import { Pressable, Text, View } from 'react-native';
import { largeTextProblems } from './large-text';

/** The check itself, on what it must and must not say (the front's review of #564). */
describe('what the large-text check says', () => {
  it('a narrow target: 28 wide with a slop only above and below is too narrow — wide enough with a slop on its sides', async () => {
    const view = await render(
      <View>
        <Pressable accessibilityRole="button" accessibilityLabel="Fermer" hitSlop={{ top: 8, bottom: 8 }} style={{ width: 28, height: 28 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Ouvrir" hitSlop={8} style={{ width: 28, height: 28 }} />
      </View>,
    );
    expect(largeTextProblems()).toEqual(['a target 28 pt wide: « Fermer »']);
    await view.unmount();
  });

  it('a pressable picture is still a target: too small, it is said — its letters are not text that must grow', async () => {
    const view = await render(
      <Pressable accessibilityRole="image" onPress={() => undefined} accessibilityLabel="Hedi" style={{ width: 32, height: 32 }}>
        <Text allowFontScaling={false}>HJ</Text>
      </Pressable>,
    );
    expect(largeTextProblems()).toEqual(['a target 32 pt high: « HJ »', 'a target 32 pt wide: « HJ »']);
    await view.unmount();
  });

  it('two buttons with words on a row that does not wrap', async () => {
    const pair = (flexWrap?: 'wrap') => (
      <View style={{ flexDirection: 'row', flexWrap }}>
        <Pressable accessibilityRole="button">
          <Text>Annuler</Text>
        </Pressable>
        <Pressable accessibilityRole="button">
          <Text>Confirmer</Text>
        </Pressable>
      </View>
    );
    const view = await render(pair());
    expect(largeTextProblems()).toEqual(['buttons on a row that does not wrap: « Annuler » « Confirmer »']);
    await view.rerender(pair('wrap'));
    expect(largeTextProblems()).toEqual([]);
    await view.unmount();
  });

  it('a fixed height around a text, and a text held small', async () => {
    const view = await render(
      <View style={{ height: 30 }}>
        <Text maxFontSizeMultiplier={1.2}>Présent</Text>
      </View>,
    );
    expect(largeTextProblems()).toEqual(['a fixed height of 30 around « Présent »: it would cut it', 'a text held under twice its size (1.2): « Présent »']);
    await view.unmount();
  });
});
