// Analytic height fog (Inigo Quilez): density(y) = FG_FOG_A * exp(-FG_FOG_B * (y - FG_FOG_Y0)),
// integrated along the view ray from the camera to the fragment. Returns the fog fraction in
// [0, 1]. The FG_FOG_* constants are #defined by the injector.
varying vec3 vFgWorldPos;

float heightFogAmount() {
  vec3 fgRay = vFgWorldPos - cameraPosition;
  float fgDist = length( fgRay );
  float fgDirY = fgRay.y / max( fgDist, 1e-4 );
  float fgBase = FG_FOG_A * exp( -FG_FOG_B * ( cameraPosition.y - FG_FOG_Y0 ) );
  float fgAmt = ( abs( fgDirY ) < 1e-3 )
    ? fgBase * fgDist
    : fgBase * ( 1.0 - exp( -FG_FOG_B * fgDirY * fgDist ) ) / ( FG_FOG_B * fgDirY );
  return clamp( 1.0 - exp( -max( fgAmt, 0.0 ) ), 0.0, 1.0 );
}
