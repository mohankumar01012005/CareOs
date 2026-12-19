/** Cuts the middle square out of a picture and shrinks it, so only a few KB are sent (and no place or camera data). */
export async function squareJpeg(file, size = 320) {
  const picture = await createImageBitmap(file);
  const side = Math.min(picture.width, picture.height);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  canvas
    .getContext('2d')
    .drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, size, size);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('This picture could not be opened.'))), 'image/jpeg', 0.8);
  });
}
