// Only the parts of three.js the shelf uses, so the browser downloads and parses less.
// Rebuild with: npm run build:three (writes assets/vendor/three-shelf.min.js)
export {
  ACESFilmicToneMapping, AdditiveBlending, BoxGeometry, CanvasTexture, CircleGeometry, Color, CylinderGeometry,
  DirectionalLight, DynamicDrawUsage, Euler, Fog, Group, HemisphereLight, ImageBitmapLoader, InstancedBufferAttribute,
  InstancedMesh, MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PCFShadowMap, PMREMGenerator,
  PerspectiveCamera, PlaneGeometry, PointLight, Quaternion, Raycaster, RepeatWrapping, SRGBColorSpace, Scene, Sphere,
  SphereGeometry, Texture, TextureLoader, Vector2, Vector3, WebGLRenderer,
} from 'three';
export { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
