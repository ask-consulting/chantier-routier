import { useColorScheme } from 'react-native';
import { dark, light, type Colors } from './tokens';

/** The palette for the phone's light or dark setting. */
export function useColors(): Colors {
  return useColorScheme() === 'dark' ? dark : light;
}
