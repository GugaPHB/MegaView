import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const outDir = path.join(process.cwd(), "test-assets");
fs.mkdirSync(outDir, { recursive: true });

// Minimal CRC32 + PNG encoder for raw RGBA8 buffers
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function encodePngRgba(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

function encodeTgaRgba(width, height, rgba) {
  const header = Buffer.alloc(18, 0);
  header[2] = 2; // Uncompressed true-color
  header.writeUInt16LE(width, 12);
  header.writeUInt16LE(height, 14);
  header[16] = 32; // 32 bpp BGRA
  header[17] = 0x28; // top-left origin + 8 alpha bits
  const body = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    body[i * 4 + 0] = rgba[i * 4 + 2]; // B
    body[i * 4 + 1] = rgba[i * 4 + 1]; // G
    body[i * 4 + 2] = rgba[i * 4 + 0]; // R
    body[i * 4 + 3] = rgba[i * 4 + 3]; // A
  }
  return Buffer.concat([header, body]);
}

// 1. Generate 256x256 ORM texture with distinct R (AO), G (Roughness), B (Metalness) & A=0 cutout quadrant
const W = 256;
const H = 256;
const ormBuf = Buffer.alloc(W * H * 4);
const albedoBuf = Buffer.alloc(W * H * 4);
const normalDxBuf = Buffer.alloc(W * H * 4);

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    // R = AO (checker + radial vignette)
    const ao = x < 128 ? 220 : 120;
    // G = Roughness (horizontal stripes)
    const rough = ((y >> 4) % 2 === 0) ? 210 : 65;
    // B = Metalness (diagonal metallic trim)
    const metal = ((x + y) % 64 < 32) ? 245 : 15;
    // A = Alpha (bottom-right quadrant has A=0, keeping full R/G/B underneath!)
    const alpha = x >= 160 && y >= 160 ? 0 : 255;

    ormBuf[i + 0] = ao;
    ormBuf[i + 1] = rough;
    ormBuf[i + 2] = metal;
    ormBuf[i + 3] = alpha;

    // Albedo pattern
    const border = x < 10 || x >= W - 10 || y < 10 || y >= H - 10;
    albedoBuf[i + 0] = border ? 45 : ((x >> 5) + (y >> 5)) % 2 === 0 ? 185 : 95;
    albedoBuf[i + 1] = border ? 140 : ((x >> 5) + (y >> 5)) % 2 === 0 ? 150 : 110;
    albedoBuf[i + 2] = border ? 215 : 85;
    albedoBuf[i + 3] = 255;

    // Normal DX (bevel around edges)
    let nx = 0;
    let ny = 0;
    if (x < 16) nx = -0.45;
    else if (x > W - 16) nx = 0.45;
    if (y < 16) ny = 0.45; // DirectX Y-down inverted check
    else if (y > H - 16) ny = -0.45;
    const nz = Math.sqrt(Math.max(0.01, 1 - nx * nx - ny * ny));
    normalDxBuf[i + 0] = Math.round((nx * 0.5 + 0.5) * 255);
    normalDxBuf[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    normalDxBuf[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    normalDxBuf[i + 3] = 255;
  }
}

fs.writeFileSync(path.join(outDir, "T_TestArmor_ORM.tga"), encodeTgaRgba(W, H, ormBuf));
fs.writeFileSync(path.join(outDir, "T_TestArmor_ORM.png"), encodePngRgba(W, H, ormBuf));

// 2. OBJ + Loose PBR Sibling Textures (Unreal ORM + Normal_DX)
const crateDir = path.join(outDir, "SM_TestCrate");
fs.mkdirSync(crateDir, { recursive: true });
fs.writeFileSync(path.join(crateDir, "SM_TestCrate_Albedo.png"), encodePngRgba(W, H, albedoBuf));
fs.writeFileSync(path.join(crateDir, "SM_TestCrate_ORM.png"), encodePngRgba(W, H, ormBuf));
fs.writeFileSync(path.join(crateDir, "SM_TestCrate_Normal_DX.png"), encodePngRgba(W, H, normalDxBuf));

const objText = `# MegaView Test Crate OBJ
o SM_TestCrate
v -0.5 0.0  0.5
v  0.5 0.0  0.5
v  0.5 1.0  0.5
v -0.5 1.0  0.5
v -0.5 0.0 -0.5
v  0.5 0.0 -0.5
v  0.5 1.0 -0.5
v -0.5 1.0 -0.5
vt 0.0 0.0
vt 1.0 0.0
vt 1.0 1.0
vt 0.0 1.0
vn  0  0  1
vn  0  0 -1
vn  0  1  0
vn  0 -1  0
vn  1  0  0
vn -1  0  0
f 1/1/1 2/2/1 3/3/1 4/4/1
f 6/1/2 5/2/2 8/3/2 7/4/2
f 4/1/3 3/2/3 7/3/3 8/4/3
f 5/1/4 6/2/4 2/3/4 1/4/4
f 2/1/5 6/2/5 7/3/5 3/4/5
f 5/1/6 1/2/6 4/3/6 8/4/6
`;
fs.writeFileSync(path.join(crateDir, "SM_TestCrate.obj"), objText, "utf8");

// 3. Valid binary glTF 2.0 (.glb) single-triangle/quad test prop with UV0 & PBR material
const positions = new Float32Array([
  -0.6, 0.0, 0.0,
   0.6, 0.0, 0.0,
   0.6, 1.2, 0.0,
  -0.6, 1.2, 0.0,
]);
const normals = new Float32Array([
  0, 0, 1,
  0, 0, 1,
  0, 0, 1,
  0, 0, 1,
]);
const uvs = new Float32Array([
  0, 0,
  1, 0,
  1, 1,
  0, 1,
]);
const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);

const binParts = [
  Buffer.from(positions.buffer),
  Buffer.from(normals.buffer),
  Buffer.from(uvs.buffer),
  Buffer.from(indices.buffer),
];
const binRaw = Buffer.concat(binParts);
const binPad = (4 - (binRaw.length % 4)) % 4;
const binChunk = Buffer.concat([binRaw, Buffer.alloc(binPad, 0)]);

const gltfJson = {
  asset: { version: "2.0", generator: "MegaView Test Asset Generator" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: "SM_TestProp" }],
  meshes: [
    {
      name: "SM_TestProp",
      primitives: [
        {
          attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
          indices: 3,
          material: 0,
        },
      ],
    },
  ],
  materials: [
    {
      name: "M_TestProp",
      pbrMetallicRoughness: {
        baseColorFactor: [0.35, 0.65, 0.95, 1.0],
        metallicFactor: 0.65,
        roughnessFactor: 0.3,
      },
      doubleSided: true,
    },
  ],
  buffers: [{ byteLength: binChunk.length }],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: positions.byteLength, target: 34962 },
    { buffer: 0, byteOffset: positions.byteLength, byteLength: normals.byteLength, target: 34962 },
    {
      buffer: 0,
      byteOffset: positions.byteLength + normals.byteLength,
      byteLength: uvs.byteLength,
      target: 34962,
    },
    {
      buffer: 0,
      byteOffset: positions.byteLength + normals.byteLength + uvs.byteLength,
      byteLength: indices.byteLength,
      target: 34963,
    },
  ],
  accessors: [
    {
      bufferView: 0,
      componentType: 5126,
      count: 4,
      type: "VEC3",
      min: [-0.6, 0.0, 0.0],
      max: [0.6, 1.2, 0.0],
    },
    { bufferView: 1, componentType: 5126, count: 4, type: "VEC3" },
    { bufferView: 2, componentType: 5126, count: 4, type: "VEC2" },
    { bufferView: 3, componentType: 5123, count: 6, type: "SCALAR" },
  ],
};

const jsonRaw = Buffer.from(JSON.stringify(gltfJson), "utf8");
const jsonPad = (4 - (jsonRaw.length % 4)) % 4;
const jsonChunk = Buffer.concat([jsonRaw, Buffer.alloc(jsonPad, 0x20)]);

const totalLen = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
const header = Buffer.alloc(12);
header.write("glTF", 0, "ascii");
header.writeUInt32LE(2, 4);
header.writeUInt32LE(totalLen, 8);

const jHdr = Buffer.alloc(8);
jHdr.writeUInt32LE(jsonChunk.length, 0);
jHdr.writeUInt32LE(0x4e4f534a, 4);

const bHdr = Buffer.alloc(8);
bHdr.writeUInt32LE(binChunk.length, 0);
bHdr.writeUInt32LE(0x004e4942, 4);

fs.writeFileSync(
  path.join(outDir, "SM_TestProp.glb"),
  Buffer.concat([header, jHdr, jsonChunk, bHdr, binChunk])
);

// 4. Uncompressed 128x128 RGBA8 DDS texture (T_TestNormal_DX.dds)
function encodeDdsRgba8(width, height, rgba) {
  const hdr = Buffer.alloc(128, 0);
  hdr.write("DDS ", 0, "ascii");
  hdr.writeUInt32LE(124, 4); // dwSize
  hdr.writeUInt32LE(0x1007 | 0x8, 8); // CAPS | HEIGHT | WIDTH | PIXELFORMAT | PITCH
  hdr.writeUInt32LE(height, 12);
  hdr.writeUInt32LE(width, 16);
  hdr.writeUInt32LE(width * 4, 20); // pitch
  hdr.writeUInt32LE(1, 28); // mipMapCount
  // DDS_PIXELFORMAT at offset 76
  hdr.writeUInt32LE(32, 76); // dwSize
  hdr.writeUInt32LE(0x41, 80); // DDPF_RGB | DDPF_ALPHAPIXELS
  hdr.writeUInt32LE(32, 88); // dwRGBBitCount
  hdr.writeUInt32LE(0x000000ff, 92); // RBitMask
  hdr.writeUInt32LE(0x0000ff00, 96); // GBitMask
  hdr.writeUInt32LE(0x00ff0000, 100); // BBitMask
  hdr.writeUInt32LE(0xff000000, 104); // ABitMask
  hdr.writeUInt32LE(0x1000, 108); // DDSCAPS_TEXTURE
  return Buffer.concat([hdr, rgba]);
}

const ddsW = 128;
const ddsH = 128;
const ddsBuf = Buffer.alloc(ddsW * ddsH * 4);
for (let y = 0; y < ddsH; y++) {
  for (let x = 0; x < ddsW; x++) {
    const i = (y * ddsW + x) * 4;
    const dx = (x - 64) / 64;
    const dy = (y - 64) / 64;
    const dist = Math.hypot(dx, dy);
    const nx = dist < 0.7 ? dx * 0.6 : 0;
    const ny = dist < 0.7 ? dy * 0.6 : 0;
    const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
    ddsBuf[i + 0] = Math.round((nx * 0.5 + 0.5) * 255);
    ddsBuf[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    ddsBuf[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    ddsBuf[i + 3] = x >= 88 && y >= 88 ? 0 : 255;
  }
}
fs.writeFileSync(path.join(outDir, "T_TestNormal_DX.dds"), encodeDdsRgba8(ddsW, ddsH, ddsBuf));

// 5. Valid ASCII FBX 7.4 mesh (SM_TestPyramid.fbx) with UV0 + Phong material
const fbxAscii = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
GlobalSettings:  {
\tVersion: 1000
\tProperties70:  {
\t\tP: "UpAxis", "int", "Integer", "",1
\t\tP: "UpAxisSign", "int", "Integer", "",1
\t\tP: "FrontAxis", "int", "Integer", "",2
\t\tP: "FrontAxisSign", "int", "Integer", "",1
\t\tP: "CoordAxis", "int", "Integer", "",0
\t\tP: "CoordAxisSign", "int", "Integer", "",1
\t\tP: "UnitScaleFactor", "double", "Number", "",100
\t}
}
Objects:  {
\tGeometry: 1001, "Geometry::SM_TestPyramid", "Mesh" {
\t\tVertices: *15 {
\t\t\ta: -0.6,0.0,0.6, 0.6,0.0,0.6, 0.6,0.0,-0.6, -0.6,0.0,-0.6, 0.0,1.2,0.0
\t\t}
\t\tPolygonVertexIndex: *16 {
\t\t\ta: 0,1,-5, 1,2,-5, 2,3,-5, 3,0,-5, 0,3,2,-2
\t\t}
\t\tGeometryVersion: 124
\t\tLayerElementUV: 0 {
\t\t\tVersion: 101
\t\t\tName: "UVMap"
\t\t\tMappingInformationType: "ByPolygonVertex"
\t\t\tReferenceInformationType: "IndexToDirect"
\t\t\tUV: *10 {
\t\t\t\ta: 0.0,0.0, 1.0,0.0, 1.0,1.0, 0.0,1.0, 0.5,0.5
\t\t\t}
\t\t\tUVIndex: *16 {
\t\t\t\ta: 0,1,4, 1,2,4, 2,3,4, 3,0,4, 0,3,2,1
\t\t\t}
\t\t}
\t\tLayerElementMaterial: 0 {
\t\t\tVersion: 101
\t\t\tName: ""
\t\t\tMappingInformationType: "AllSame"
\t\t\tReferenceInformationType: "IndexToDirect"
\t\t\tMaterials: *1 {
\t\t\t\ta: 0
\t\t\t}
\t\t}
\t\tLayer: 0 {
\t\t\tVersion: 100
\t\t\tLayerElement:  {
\t\t\t\tType: "LayerElementUV"
\t\t\t\tTypedIndex: 0
\t\t\t}
\t\t\tLayerElement:  {
\t\t\t\tType: "LayerElementMaterial"
\t\t\t\tTypedIndex: 0
\t\t\t}
\t\t}
\t}
\tModel: 1002, "Model::SM_TestPyramid", "Mesh" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t}
\t\tShading: T
\t\tCulling: "CullingOff"
\t}
\tMaterial: 1003, "Material::M_Pyramid", "" {
\t\tVersion: 102
\t\tShadingModel: "phong"
\t\tMultiLayer: 0
\t\tProperties70:  {
\t\t\tP: "DiffuseColor", "Color", "", "A",0.22,0.68,0.95
\t\t\tP: "SpecularColor", "Color", "", "A",0.8,0.8,0.8
\t\t\tP: "ShininessExponent", "Number", "", "A",45
\t\t}
\t}
}
Connections:  {
\tC: "OO",1001,1002
\tC: "OO",1003,1002
\tC: "OO",1002,0
}
`;
fs.writeFileSync(path.join(outDir, "SM_TestPyramid.fbx"), fbxAscii, "utf8");

// 6. T_AlphaTest.png (256x256 with semi-transparent gradients A=128 + bright cyan RGB hidden under A=0)
const alphaTestBuf = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (x >= 128 && y >= 128) {
      // Hidden bright cyan RGB under A=0!
      alphaTestBuf[i + 0] = 0;
      alphaTestBuf[i + 1] = 240;
      alphaTestBuf[i + 2] = 255;
      alphaTestBuf[i + 3] = 0;
    } else if (x < 128 && y < 128) {
      // Semi-transparent orange/amber gradient (A=128) so Straight vs Premult differs visually
      alphaTestBuf[i + 0] = 255;
      alphaTestBuf[i + 1] = Math.round((x / 127) * 200);
      alphaTestBuf[i + 2] = 40;
      alphaTestBuf[i + 3] = 128;
    } else {
      // High-contrast checkerboard opaque pattern
      const blk = ((x >> 4) + (y >> 4)) % 2 === 0;
      alphaTestBuf[i + 0] = blk ? 245 : 35;
      alphaTestBuf[i + 1] = blk ? 245 : 42;
      alphaTestBuf[i + 2] = blk ? 245 : 58;
      alphaTestBuf[i + 3] = 255;
    }
  }
}
fs.writeFileSync(path.join(outDir, "T_AlphaTest.png"), encodePngRgba(W, H, alphaTestBuf));

// 7. FBX_UnrealPack/Meshes/SM_Armor.fbx + ../Textures/T_Armor_BC.png, T_Armor_N_DX.png, T_Armor_OcclusionRoughnessMetallic.png
const fbxPackRoot = path.join(outDir, "FBX_UnrealPack");
const fbxMeshesDir = path.join(fbxPackRoot, "Meshes");
const fbxTexturesDir = path.join(fbxPackRoot, "Textures");
fs.mkdirSync(fbxMeshesDir, { recursive: true });
fs.mkdirSync(fbxTexturesDir, { recursive: true });

const armorBcBuf = Buffer.alloc(W * H * 4);
const armorOrmBuf = Buffer.alloc(W * H * 4);
const armorNrmBuf = Buffer.alloc(W * H * 4);

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const isLeft = x < 128;
    // Albedo: warm silver/gold on glossy metal half, slate/tan matte weave on right half
    armorBcBuf[i + 0] = isLeft ? 215 : 155;
    armorBcBuf[i + 1] = isLeft ? 195 : 115;
    armorBcBuf[i + 2] = isLeft ? 150 : 85;
    armorBcBuf[i + 3] = 255;

    // Unreal ORM: Left = glossy metal (AO=255, Rough=35, Metal=255), Right = matte dielectric (AO=140, Rough=245, Metal=0)
    armorOrmBuf[i + 0] = isLeft ? 255 : 140;
    armorOrmBuf[i + 1] = isLeft ? 35 : 245;
    armorOrmBuf[i + 2] = isLeft ? 255 : 0;
    armorOrmBuf[i + 3] = 255;

    // DirectX Normal bevel diamond ridges
    const nx = Math.sin((x / W) * Math.PI * 8) * 0.35;
    const ny = Math.cos((y / H) * Math.PI * 8) * 0.35;
    const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
    armorNrmBuf[i + 0] = Math.round((nx * 0.5 + 0.5) * 255);
    armorNrmBuf[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    armorNrmBuf[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    armorNrmBuf[i + 3] = 255;
  }
}
fs.writeFileSync(path.join(fbxTexturesDir, "T_Armor_BC.png"), encodePngRgba(W, H, armorBcBuf));
fs.writeFileSync(path.join(fbxTexturesDir, "T_Armor_N_DX.png"), encodePngRgba(W, H, armorNrmBuf));
fs.writeFileSync(
  path.join(fbxTexturesDir, "T_Armor_OcclusionRoughnessMetallic.png"),
  encodePngRgba(W, H, armorOrmBuf)
);

const armorFbx = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
GlobalSettings:  {
\tVersion: 1000
\tProperties70:  {
\t\tP: "UpAxis", "int", "Integer", "",1
\t\tP: "UpAxisSign", "int", "Integer", "",1
\t\tP: "FrontAxis", "int", "Integer", "",2
\t\tP: "FrontAxisSign", "int", "Integer", "",1
\t\tP: "CoordAxis", "int", "Integer", "",0
\t\tP: "CoordAxisSign", "int", "Integer", "",1
\t\tP: "UnitScaleFactor", "double", "Number", "",100
\t}
}
Objects:  {
\tGeometry: 2001, "Geometry::SM_Armor", "Mesh" {
\t\tVertices: *24 {
\t\t\ta: -0.7,0.0,0.5, 0.7,0.0,0.5, 0.7,1.4,0.5, -0.7,1.4,0.5, -0.7,0.0,-0.5, 0.7,0.0,-0.5, 0.7,1.4,-0.5, -0.7,1.4,-0.5
\t\t}
\t\tPolygonVertexIndex: *24 {
\t\t\ta: 0,1,2,-4, 5,4,7,-7, 3,2,6,-8, 4,5,1,-1, 1,5,6,-3, 4,0,3,-8
\t\t}
\t\tGeometryVersion: 124
\t\tLayerElementUV: 0 {
\t\t\tVersion: 101
\t\t\tName: "UVMap"
\t\t\tMappingInformationType: "ByPolygonVertex"
\t\t\tReferenceInformationType: "IndexToDirect"
\t\t\tUV: *8 {
\t\t\t\ta: 0.0,0.0, 1.0,0.0, 1.0,1.0, 0.0,1.0
\t\t\t}
\t\t\tUVIndex: *24 {
\t\t\t\ta: 0,1,2,3, 0,1,2,3, 0,1,2,3, 0,1,2,3, 0,1,2,3, 0,1,2,3
\t\t\t}
\t\t}
\t\tLayerElementMaterial: 0 {
\t\t\tVersion: 101
\t\t\tName: ""
\t\t\tMappingInformationType: "AllSame"
\t\t\tReferenceInformationType: "IndexToDirect"
\t\t\tMaterials: *1 {
\t\t\t\ta: 0
\t\t\t}
\t\t}
\t\tLayer: 0 {
\t\t\tVersion: 100
\t\t\tLayerElement:  {
\t\t\t\tType: "LayerElementUV"
\t\t\t\tTypedIndex: 0
\t\t\t}
\t\t\tLayerElement:  {
\t\t\t\tType: "LayerElementMaterial"
\t\t\t\tTypedIndex: 0
\t\t\t}
\t\t}
\t}
\tModel: 2002, "Model::SM_Armor", "Mesh" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t}
\t\tShading: T
\t\tCulling: "CullingOff"
\t}
\tMaterial: 2003, "Material::M_Armor", "" {
\t\tVersion: 102
\t\tShadingModel: "phong"
\t\tMultiLayer: 0
\t\tProperties70:  {
\t\t\tP: "DiffuseColor", "Color", "", "A",1,1,1
\t\t\tP: "SpecularColor", "Color", "", "A",0.1,0.1,0.1
\t\t}
\t}
}
Connections:  {
\tC: "OO",2001,2002
\tC: "OO",2003,2002
\tC: "OO",2002,0
}
`;
fs.writeFileSync(path.join(fbxMeshesDir, "SM_Armor.fbx"), armorFbx, "utf8");

// 8. SM_HighPoly_Test.obj (~20,000 triangles displaced sphere with UV0 for 3D <-> UV performance testing)
const segU = 100;
const segV = 100;
const hpLines = ["# MegaView HighPoly Test OBJ (20,000 tris)"];
for (let j = 0; j <= segV; j++) {
  const v = j / segV;
  const phi = v * Math.PI;
  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    const theta = u * Math.PI * 2;
    const r = 0.75 + 0.08 * Math.sin(theta * 6) * Math.sin(phi * 5);
    const px = r * Math.sin(phi) * Math.cos(theta);
    const py = 0.85 + r * Math.cos(phi);
    const pz = r * Math.sin(phi) * Math.sin(theta);
    hpLines.push(`v ${px.toFixed(5)} ${py.toFixed(5)} ${pz.toFixed(5)}`);
    hpLines.push(`vt ${u.toFixed(5)} ${(1 - v).toFixed(5)}`);
  }
}
const stride = segU + 1;
for (let j = 0; j < segV; j++) {
  for (let i = 0; i < segU; i++) {
    const a = j * stride + i + 1;
    const b = a + 1;
    const c = (j + 1) * stride + i + 1;
    const d = c + 1;
    hpLines.push(`f ${a}/${a} ${c}/${c} ${b}/${b}`);
    hpLines.push(`f ${b}/${b} ${c}/${c} ${d}/${d}`);
  }
}
fs.writeFileSync(path.join(outDir, "SM_HighPoly_Test.obj"), hpLines.join("\n"), "utf8");

console.log("[generate-test-assets] Generated test assets in test-assets/");
