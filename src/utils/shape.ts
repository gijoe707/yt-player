/** The shape of the player box: tall for vertical and square videos, 16:9 for everything wider. */
export const boxAspect = (aspect: number) => (aspect <= 1 ? aspect : 16 / 9);
