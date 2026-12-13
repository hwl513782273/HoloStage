// body_cel VERTEX main() - owned by the pipeline. The spine (objnormal / skin / placement /
// worldpos / shadow) is inline; feature varying-writers plug in at the hook markers. `place`
// holds the core default placement (MVP + world position + world normal), which drops when a
// feature places the vertex itself (billboard).
void main() {
  //@pre_spine
  //@uv
  //@pre_normal
  //@objectNormal
  //@tangent_obj
  //@skin
  //@place
  //@vWorldPos
  //@tangent_world
  //@shadow
  //@post_spine
}
