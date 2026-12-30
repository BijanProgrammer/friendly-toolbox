export const snappfoodImageVisibler = () => {
  document
    .querySelectorAll<HTMLImageElement>('img[alt="foods icon"]')
    .forEach((image) => {
      image.style.opacity = "0";
    });
};
