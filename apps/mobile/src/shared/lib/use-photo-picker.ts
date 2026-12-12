import * as ImagePicker from 'expo-image-picker';
import { Alert } from 'react-native';
import { useI18n } from '@/shared/i18n/i18n-provider';

export interface PickedPhoto {
  uri: string;
  name: string;
  /** In pixels, as the camera gave them: what `preparePhoto` scales from. */
  width?: number;
  height?: number;
}

/**
 * The camera, behind a call that returns photos or nothing.
 *
 * Permission is asked at the moment it is needed, never at launch: a worker
 * opening the app for the roll call has no reason to be asked about his camera.
 * A refusal says what was refused instead of failing silently.
 */
export function usePhotoPicker() {
  const { t } = useI18n();
  const toPhotos = (result: ImagePicker.ImagePickerResult): PickedPhoto[] =>
    result.canceled
      ? []
      : result.assets.map((asset, index) => ({
          uri: asset.uri,
          name: asset.fileName ?? `photo-${Date.now()}-${index}.jpg`,
          width: asset.width,
          height: asset.height,
        }));

  const takePhoto = async (): Promise<PickedPhoto[]> => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(t('camera.refused'), t('camera.allow'));
      return [];
    }
    return toPhotos(await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 }));
  };

  return { takePhoto };
}
