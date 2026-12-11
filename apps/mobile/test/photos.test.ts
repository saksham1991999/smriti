import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';
import { expoPhotoSource } from '../src/platform/photos';

test('re-encodes an oversized photo as JPEG and removes the temporary output', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'web');
  const revoke = jest.fn();
  const oldRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = revoke;
  const releaseImage = jest.fn();
  const saveAsync = jest.fn().mockResolvedValue({ uri: 'blob:prepared', width: 2048, height: 1024 });
  const context = { resize: jest.fn(), renderAsync: jest.fn().mockResolvedValue({ width: 2048, height: 1024, saveAsync, release: releaseImage }), release: jest.fn() };
  const manipulate = jest.spyOn(ImageManipulator, 'manipulate').mockReturnValue(context as never);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn().mockResolvedValue({ blob: async () => new Blob(['jpeg'], { type: 'image/jpeg' }) }) as typeof fetch;
  try {
    const result = await expoPhotoSource.prepare({ uri: 'file:///original', width: 4000, height: 2000, mimeType: 'image/jpeg' });
    expect(manipulate).toHaveBeenCalledWith('file:///original');
    expect(context.resize).toHaveBeenCalledWith({ width: 2048 });
    expect(saveAsync).toHaveBeenCalledWith({ format: SaveFormat.JPEG, compress: 0.8 });
    expect(result.body.type).toBe('image/jpeg');
    expect(context.release).toHaveBeenCalledTimes(1);
    expect(releaseImage).toHaveBeenCalledTimes(1);
    result.cleanup();
    expect(revoke).toHaveBeenCalledWith('blob:prepared');
  } finally {
    globalThis.fetch = originalFetch;
    URL.revokeObjectURL = oldRevoke;
    manipulate.mockRestore();
    platform.restore();
  }
});

test('caps the rendered long edge when the picker dimensions do not match orientation', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'web');
  const originalFetch = globalThis.fetch;
  const oldRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = jest.fn();
  globalThis.fetch = jest.fn().mockResolvedValue({ blob: async () => new Blob(['jpeg']) }) as typeof fetch;
  const first = { width: 2048, height: 2730, release: jest.fn() };
  const second = { width: 1536, height: 2048, release: jest.fn(), saveAsync: jest.fn().mockResolvedValue({ uri: 'blob:prepared' }) };
  const context = { resize: jest.fn(), renderAsync: jest.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second), release: jest.fn() };
  const manipulate = jest.spyOn(ImageManipulator, 'manipulate').mockReturnValue(context as never);
  try {
    const result = await expoPhotoSource.prepare({ uri: 'file:///original', width: 4000, height: 3000, mimeType: 'image/jpeg' });
    expect(context.resize.mock.calls).toEqual([[{ width: 2048 }], [{ height: 2048 }]]);
    expect(first.release).toHaveBeenCalledTimes(1);
    expect(second.release).toHaveBeenCalledTimes(1);
    result.cleanup();
  } finally {
    globalThis.fetch = originalFetch;
    URL.revokeObjectURL = oldRevoke;
    manipulate.mockRestore();
    platform.restore();
  }
});
