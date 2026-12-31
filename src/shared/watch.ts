/** How long the watch camera stays on one vehicle (the server cuts, and the stream's telop fits one round of languages into it) */
export const SHOT_MS = 20_000;
/** How long before the cut the next place is decided, so that its map can be sent and drawn while the present one is still shown */
export const AHEAD_MS = 15_000;
/** How far (tiles) the camera moves across a town during one shot */
export const PAN_TILES = 14;
