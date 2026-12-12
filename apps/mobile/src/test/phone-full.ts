import AsyncStorage from '@react-native-async-storage/async-storage';

/** The phone refuses every write from now on, its storage full; gives back what frees it. Always freed by the test. */
export function fillPhone(): () => void {
  const setItem = AsyncStorage.setItem;
  AsyncStorage.setItem = async () => {
    throw new Error('database or disk is full');
  };
  return () => {
    AsyncStorage.setItem = setItem;
  };
}
