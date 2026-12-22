// Only the parts of three.js the shelf uses, so the browser downloads and parses less.
// Rebuild with: npm run build:three (writes assets/vendor/three-shelf.min.js)
export {
  AmbientLight, BoxGeometry, CanvasTexture, CircleGeometry, Color, CylinderGeometry,
  DirectionalLight, DynamicDrawUsage, Euler, Group, ImageBitmapLoader, InstancedBufferAttribute,
  InstancedMesh, MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, NoToneMapping, PCFShadowMap, PMREMGenerator,
  PerspectiveCamera, PlaneGeometry, Quaternion, Raycaster, SRGBColorSpace, Scene, Sphere,
  Texture, TextureLoader, Vector2, Vector3, WebGLRenderer,
} from 'three';
export { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
