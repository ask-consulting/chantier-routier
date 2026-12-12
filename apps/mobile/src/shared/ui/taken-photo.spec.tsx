import { render, screen } from '@testing-library/react-native';
import { TakenPhoto } from './taken-photo';

const show = (uri: string) => render(<TakenPhoto photo={{ uri, name: 'a.jpg' } as never} label="Photo 1" style={null} />);

describe('a photo just taken', () => {
  it.each(['file:///cache/a.jpg', 'content://media/picker/0/a'])('shows one on the phone: %s', async (uri) => {
    await show(uri);
    expect(screen.getByLabelText('Photo 1').props.source).toEqual({ uri });
  });

  it.each(['https://files.test/a.jpg?sig=x', 'HTTPS://files.test/a.jpg', 'http://files.test/a.jpg', '//files.test/a.jpg', 'data:image/png;base64,AA', ''])('shows nothing for any other address: « %s »', async (uri) => {
    await show(uri);
    expect(screen.queryByLabelText('Photo 1')).toBeNull();
  });
});
