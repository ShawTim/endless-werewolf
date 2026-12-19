// Portrait-only depth of field, before bloom. Use the main colour pass's
// perspective depth rather than drawing the entire village a second time.
import { DepthTexture, Vector2 } from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

export function addPortraitLens(composer) {
  for (const target of [composer.renderTarget1, composer.renderTarget2]) {
    target.depthTexture = new DepthTexture(target.width, target.height);
  }
  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      depth: { value: null },
      pixel: { value: new Vector2() },
      near: { value: 0.1 },
      far: { value: 100 },
      focus: { value: 4 },
    },
    vertexShader: `varying vec2 vUv;
      void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vUv;
      uniform sampler2D tDiffuse, depth;
      uniform vec2 pixel;
      uniform float near, far, focus;
      float distanceAt(vec2 uv) {
        return near * far / (far - texture2D(depth, uv).x * (far-near));
      }
      void main(){
        float z = distanceAt(vUv);
        vec4 sum=texture2D(tDiffuse,vUv);
        // The speaker, their prop and the front of the table stay crisp.
        float blur=smoothstep(focus+.62,focus+5.,z);
        if(blur>.01){
          float weight=1.;
          vec2 offset=vec2(1.,0.);
          mat2 turn=mat2(-.73737,.67549,-.67549,-.73737);
          for(int i=1;i<=16;i++) {
            vec2 uv=vUv+offset*sqrt(float(i))*.25*pixel*blur;
            // Reject taps across the silhouette to avoid a dark halo.
            float w=smoothstep(focus+.45,focus+1.4,distanceAt(uv));
            sum+=texture2D(tDiffuse,uv)*w;
            weight+=w;
            offset=turn*offset;
          }
          sum.rgb*=mix(vec3(1.),vec3(.78,.83,.92),blur)/weight;
        }
        gl_FragColor=vec4(sum.rgb,1.);
      }`,
  });
  pass.enabled = false;
  composer.addPass(pass);
  return (active, camera, distance) => {
    pass.enabled = !!active;
    if (!active) return;
    // RenderPass writes to readBuffer without swapping. Which target this is
    // can change when the pass is toggled, so resolve it just before rendering.
    const { width, height, depthTexture } = composer.readBuffer;
    const u = pass.uniforms;
    u.depth.value = depthTexture;
    u.near.value = camera.near;
    u.far.value = camera.far;
    u.focus.value = distance;
    u.pixel.value.set((0.008 * height) / width, 0.008);
  };
}
