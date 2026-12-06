// 種類の定義。地形生成・メッシュ化・テクスチャ・UI で共有する。

export const AIR = 0;
export const GRASS = 1;
export const DIRT = 2;
export const STONE = 3;
export const SAND = 4;
export const WATER = 5;
export const WOOD = 6;
export const LEAVES = 7;
export const PLANK = 8;
export const SNOW = 9;
export const BEDROCK = 10;

export const BLOCK_NAMES = {
  [GRASS]: '草ブロック',
  [DIRT]: '土',
  [STONE]: '石',
  [SAND]: '砂',
  [WATER]: '水',
  [WOOD]: '木',
  [LEAVES]: '葉',
  [PLANK]: '板材',
  [SNOW]: '雪',
  [BEDROCK]: '岩盤',
};

// ホットバーに並べる種類（1〜9 のキーと対応）。
export const HOTBAR = [GRASS, DIRT, STONE, SAND, WOOD, LEAVES, PLANK, SNOW, WATER];

export function isSolid(type) {
  return type !== AIR && type !== WATER;
}

// 隣接面の描画を隠すかどうか（水は透過するためOpaqueにしない）。
export function isOpaque(type) {
  return type !== AIR && type !== WATER;
}

// テクスチャ配列のレイヤー番号。
export const LAYER = {
  GRASS_TOP: 0,
  GRASS_SIDE: 1,
  DIRT: 2,
  STONE: 3,
  SAND: 4,
  WATER: 5,
  WOOD_SIDE: 6,
  WOOD_TOP: 7,
  LEAVES: 8,
  PLANK: 9,
  SNOW: 10,
  BEDROCK: 11,
};
export const LAYER_COUNT = 12;

// 面の番号: 0=+x 1=-x 2=+y 3=-y 4=+z 5=-z
export function faceLayer(type, face) {
  switch (type) {
    case GRASS:
      if (face === 2) return LAYER.GRASS_TOP;
      if (face === 3) return LAYER.DIRT;
      return LAYER.GRASS_SIDE;
    case DIRT:
      return LAYER.DIRT;
    case STONE:
      return LAYER.STONE;
    case SAND:
      return LAYER.SAND;
    case WATER:
      return LAYER.WATER;
    case WOOD:
      return face === 2 || face === 3 ? LAYER.WOOD_TOP : LAYER.WOOD_SIDE;
    case LEAVES:
      return LAYER.LEAVES;
    case PLANK:
      return LAYER.PLANK;
    case SNOW:
      return LAYER.SNOW;
    case BEDROCK:
      return LAYER.BEDROCK;
    default:
      return LAYER.STONE;
  }
}
