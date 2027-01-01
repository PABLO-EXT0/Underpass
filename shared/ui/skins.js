// What the Scales look is made of, without the drawing: the servers' colours and the skins.

/** Every server's top, bottom and edge colour of armor, the shape it covers and its markings. Reused after the fifth server. */
export const CO = [
  [[0.0, 0.85, 0.7], [0.14, 0.08, 1], [1, 0.22, 0.8], [2.35, 0.1, 1.1, 0.98], [0.9, 0.1, 0.75]],
  [[1, 0.1, 0.38], [0.42, 0.03, 0.95], [1, 0.7, 0.1], [3.6, 0, 0.98, 1], [1, 0.62, 0.05]],
  [[0.16, 0.6, 1], [0.02, 0.1, 0.85], [0.3, 1, 0.75], [2, -0.2, 1.16, 0.92], [0.35, 1, 0.55]],
  [[0.6, 0.95, 0.05], [0, 0.42, 0.32], [1, 0.85, 0.15], [2.7, 0.04, 0.86, 1.12], [1, 0.35, 0.1]],
  [[1, 0.55, 0.04], [0.95, 0.03, 0.25], [1, 0.25, 0.9], [2.2, 0.26, 1.16, 1], [1, 0.1, 0.55]],
];
const GOLD = [[1, 0.66, 0.16], [0.62, 0.22, 0.02], [1, 0.92, 0.6], 0, [1, 0.9, 0.5]], BONE = [[0.95, 0.88, 0.78], [0.5, 0.42, 0.5], [0.5, 0.8, 1], 0, [0.35, 0.3, 0.4]];
const LAVA = [[1, 0.3, 0.03], [0.4, 0.02, 0.01], [1, 0.55, 0.1], 0, [1, 0.2, 0.02]], GALAXY = [[0.34, 0.12, 0.95], [0.02, 0.05, 0.42], [1, 0.3, 0.85], 0, [0.1, 0.55, 1]], PHOENIX = [[1, 0.42, 0.03], [0.75, 0.02, 0.06], [1, 0.8, 0.25], 0, [1, 0.12, 0.03]];

/** Saved name, shown name, protected days that open it, shape of the scale, own colours (or the server's), material. */
export const SKINS = [
  ["round", "Round", 0, 0, 0, 0], ["pointed", "Pointed", 0, 1, 0, 0], ["shingle", "Shingle", 3, 2, 0, 0], ["leaf", "Leaf", 5, 3, 0, 0],
  ["neon", "Neon", 7, 0, 0, 1], ["bone", "Bone", 10, 0, BONE, 0], ["opal", "Opal", 12, 0, 0, 2], ["glass", "Glass", 14, 1, 0, 3],
  ["lava", "Lava", 17, 0, LAVA, 4], ["chrome", "Chrome", 20, 0, 0, 5], ["peacock", "Peacock", 24, 3, 0, 6], ["galaxy", "Galaxy", 28, 0, GALAXY, 7],
  ["gold", "Gold", 32, 1, GOLD, 0], ["disco", "Disco", 40, 2, 0, 8], ["phoenix", "Phoenix", 60, 1, PHOENIX, 9],
].map(([id, name, need, shape, colors, material]) => ({ id, name, need, shape, colors, material }));

// The Road look saved a car's name in the same place. Each car opened after as many days as the skin it becomes.
const CARS = { hatch: "round", van: "pointed", beetle: "shingle", taxi: "leaf", cream: "neon", racer: "glass" };
/** Which skin a saved name means. */
export const skinAt = (saved) => Math.max(0, SKINS.findIndex((s) => s.id === (CARS[saved] || saved)));

/** A linear colour as CSS. */
export const hex = (c) => `rgb(${c.map((v) => Math.round(255 * Math.min(1, v) ** (1 / 2.2) * 0.96)).join()})`;
