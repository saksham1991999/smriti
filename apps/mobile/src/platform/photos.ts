import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

/** One photo of one question (AI photo doubts). Never kept on the device after it is sent. */
export interface PickedPhoto {
  uri: string;
  width: number;
  height: number;
  mimeType: string;
}

export type PhotoResult = { status: 'picked'; photo: PickedPhoto } | { status: 'cancelled' } | { status: 'denied' };

/** The camera and the photo library behind one interface, so screens and tests don't touch the native module. */
export interface PhotoSource {
  takePhoto(): Promise<PhotoResult>;
  choosePhoto(): Promise<PhotoResult>;
  /** The re-encoded JPEG (no EXIF, at most 2048 px): its bytes and its file. */
  prepare(photo: PickedPhoto): Promise<{ body: Blob; uri: string; cleanup(): void }>;
}

const OPTIONS: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, quality: 0.7, exif: false, base64: false };

function toResult(r: ImagePicker.ImagePickerResult): PhotoResult {
  const a = r.canceled ? null : r.assets[0];
  if (!a) return { status: 'cancelled' };
  return { status: 'picked', photo: { uri: a.uri, width: a.width, height: a.height, mimeType: a.mimeType ?? 'image/jpeg' } };
}

/** expo-image-picker: asks for permission on first use; no EXIF (no location) is read. */
export const expoPhotoSource: PhotoSource = {
  async takePhoto() {
    const p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) return { status: 'denied' };
    return toResult(await ImagePicker.launchCameraAsync(OPTIONS));
  },
  async choosePhoto() {
    const p = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!p.granted) return { status: 'denied' };
    return toResult(await ImagePicker.launchImageLibraryAsync(OPTIONS));
  },
  async prepare(photo) {
    if (photo.width <= 0 || photo.height <= 0) throw new Error('Invalid photo dimensions');
    const context = ImageManipulator.manipulate(photo.uri);
    const longEdge = Math.max(photo.width, photo.height);
    if (longEdge > 2048) context.resize(photo.width >= photo.height ? { width: 2048 } : { height: 2048 });
    let uri: string | undefined;
    try {
      let image = await context.renderAsync();
      if (Math.max(image.width, image.height) > 2048) {
        const size = image.width >= image.height ? { width: 2048 } : { height: 2048 };
        image.release();
        context.resize(size);
        image = await context.renderAsync();
      }
      try {
        const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
        uri = saved.uri;
      } finally {
        image.release();
      }
    } finally {
      context.release();
    }
    const preparedUri = uri;
    const cleanup = () => {
      if (Platform.OS === 'web') URL.revokeObjectURL(preparedUri);
      else {
        try { new File(preparedUri).delete(); } catch { /* The cache may already be gone. */ }
      }
    };
    try {
      const body = Platform.OS === 'web' ? await (await fetch(preparedUri)).blob() : new File(preparedUri);
      if (body.size === 0 || body.size > 4 * 1024 * 1024) throw new Error('Invalid photo size');
      return { body, uri: preparedUri, cleanup };
    } catch (error) {
      cleanup();
      throw error;
    }
  },
};

/** FakePhotoSource for tests: returns what it is told to. */
export class FakePhotoSource implements PhotoSource {
  constructor(public next: PhotoResult = { status: 'picked', photo: { uri: 'file:///fake/question.jpg', width: 1200, height: 900, mimeType: 'image/jpeg' } }) {}
  async takePhoto() {
    return this.next;
  }
  async choosePhoto() {
    return this.next;
  }
  async prepare() {
    return { body: new Blob(['fake jpeg'], { type: 'image/jpeg' }), uri: 'file:///fake/prepared.jpg', cleanup() {} };
  }
}
