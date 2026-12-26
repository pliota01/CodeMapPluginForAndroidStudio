import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Parser, Language } from 'web-tree-sitter';
const { WebGLRenderer, Scene, PerspectiveCamera, Color, Fog, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, BoxGeometry, ConeGeometry, TubeGeometry, QuadraticBezierCurve3, CanvasTexture, Vector2, Vector3, Box3, Raycaster, AmbientLight, DirectionalLight, SRGBColorSpace, LinearFilter, LinearMipmapLinearFilter, DoubleSide, GridHelper, Quaternion } = T;
globalThis.THREE = { WebGLRenderer, Scene, PerspectiveCamera, Color, Fog, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, BoxGeometry, ConeGeometry, TubeGeometry, QuadraticBezierCurve3, CanvasTexture, Vector2, Vector3, Box3, Raycaster, AmbientLight, DirectionalLight, SRGBColorSpace, LinearFilter, LinearMipmapLinearFilter, DoubleSide, GridHelper, Quaternion, OrbitControls };
globalThis.TS = { Parser, Language };
