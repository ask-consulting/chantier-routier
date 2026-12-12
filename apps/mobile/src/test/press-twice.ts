import { act, type screen } from '@testing-library/react-native';

type TestInstance = ReturnType<typeof screen.getByText>;

/**
 * Two presses in one instant: the second comes before the screen is drawn
 * again, the button not yet shown as disabled. `fireEvent.press` draws after
 * each one: the button's own handler is called instead.
 */
export async function pressTwice(element: TestInstance): Promise<void> {
  let button: TestInstance | null = element;
  while (button && typeof button.props.onClick !== 'function') {
    button = button.parent;
  }
  if (!button) {
    throw new Error('Nothing to press here.');
  }
  const press = button.props.onClick as (event: object) => void;
  await act(async () => {
    press({});
    press({});
  });
}
