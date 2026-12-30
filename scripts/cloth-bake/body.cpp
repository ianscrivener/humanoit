// Static body contact queries.
// Refit a triangle BVH in the exact skinned pose. Units in metres.
// No dependency on a particular mesh library or a Blender installation.
#ifdef __APPLE__
#include <dispatch/dispatch.h>
#endif
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <vector>
#include <limits>
namespace {
struct V {
  float x,y,z;
  float operator[](int i)const{return i==0?x:i==1?y:z;}
  V operator+(V a)const{return {x+a.x,y+a.y,z+a.z};}
  V operator-(V a)const{return {x-a.x,y-a.y,z-a.z};}
  V operator*(float k)const{return {x*k,y*k,z*k};}
  float dot(V a)const{return x*a.x+y*a.y+z*a.z;}
  V cross(V a)const{return {y*a.z-z*a.y,z*a.x-x*a.z,x*a.y-y*a.x};}
  float len2()const{return dot(*this);}
  V unit()const{return *this*(1.f/std::sqrt(std::max(1e-36f,len2())));}
};
V mmin(V a,V b){return {std::min(a.x,b.x),std::min(a.y,b.y),std::min(a.z,b.z)};}
V mmax(V a,V b){return {std::max(a.x,b.x),std::max(a.y,b.y),std::max(a.z,b.z)};}
struct Box {
  V lo={1e20f,1e20f,1e20f},hi={-1e20f,-1e20f,-1e20f};
  void add(V q){lo=mmin(lo,q);hi=mmax(hi,q);}
  void add(Box q){lo=mmin(lo,q.lo);hi=mmax(hi,q.hi);}
  bool overlaps(const Box &b)const{
    return lo.x<=b.hi.x&&lo.y<=b.hi.y&&lo.z<=b.hi.z&&
           hi.x>=b.lo.x&&hi.y>=b.lo.y&&hi.z>=b.lo.z;
  }
  float dist2(V p)const{return mmax(mmax(lo-p,p-hi),V{}).len2();}
};
struct Tri {int i,j,k;};
struct Shape {
  V a,b,c;
  Box box()const{return {mmin(a,mmin(b,c)),mmax(a,mmax(b,c))};}
  V normal()const{return (b-a).cross(c-a);}
  V blend(V w)const{return a*w.x+b*w.y+c*w.z;}
  // Region tests for the Euclidean closest point on a triangle.
  V bary(V p)const{
    V u=b-a,v=c-a,h=p-a;
    float x=h.dot(u),y=h.dot(v);
    if(x<=0&&y<=0)return {1,0,0};
    float xb=(p-b).dot(u),yb=(p-b).dot(v);
    if(xb>=0&&yb<=xb)return {0,1,0};
    float wc=x*yb-xb*y;
    if(wc<=0&&x>=0&&xb<=0){float t=x/std::max(1e-30f,x-xb);return {1-t,t,0};}
    float xc=(p-c).dot(u),yc=(p-c).dot(v);
    if(yc>=0&&xc<=yc)return {0,0,1};
    float wb=xc*y-x*yc;
    if(wb<=0&&y>=0&&yc<=0){float t=y/std::max(1e-30f,y-yc);return {1-t,0,t};}
    float wa=xb*yc-xc*yb;
    if(wa<=0&&yb>=xb&&xc>=yc){float t=(yb-xb)/std::max(1e-30f,(yb-xb)+(xc-yc));return {0,1-t,t};}
    return V{wa,wb,wc}*(1.f/std::max(1e-35f,wa+wb+wc));
  }
  bool pierces(V x,V y)const{
    // Moller-Trumbore on a segment. Scale epsilon by the edge lengths.
    V d=y-x,u=b-a,v=c-a,h=d.cross(v),s=x-a,t=s.cross(u);
    float det=u.dot(h);
    if(std::abs(det)<1.e-7f*std::sqrt(d.len2()*u.len2()*v.len2()))return false;
    if(det==0.f)return false;
    float inv=1/det,r=s.dot(h)*inv;
    if(r<0||r>1)return false;
    float q=d.dot(t)*inv;
    if(q<0||q+r>1)return false;
    float f=v.dot(t)*inv;
    return f>=0&&f<=1;
  }
  bool intersects(const Shape &b2)const{
    return pierces(b2.a,b2.b)||pierces(b2.b,b2.c)||pierces(b2.c,b2.a)||
           b2.pierces(a,b)||b2.pierces(b,c)||b2.pierces(c,a);
  }
};
Shape shape(const V*p,Tri t){return {p[t.i],p[t.j],p[t.k]};}
struct Node {Box box; int begin=0,end=0,left=-1,right=-1;};
struct Hit {V point{},normal{},bary{};float d2;int id=-1;};
struct Tree {
  std::vector<Tri> faces;
  std::vector<int> order,weld;
  std::vector<V> normals;
  std::vector<Node> nodes;
  std::vector<Shape> triangles;
  std::vector<std::array<int,2>> hits;
  int split(int begin,int end){
    int idx=(int)nodes.size();
    Node node;
    node.begin=begin;node.end=end;
    nodes.push_back(node);
    if(end-begin>6){
      Box bounds;
      for(int j=begin;j<end;j++)bounds.add(triangles[order[j]].box());
      V len=bounds.hi-bounds.lo;
      int axis=len.x>len.y?0:1;if(len.z>len[axis])axis=2;
      int mid=(begin+end)/2;
      auto key=[&](int k){auto s=triangles[k];return s.a[axis]+s.b[axis]+s.c[axis];};
      std::nth_element(order.begin()+begin,order.begin()+mid,order.begin()+end,[&](int a,int b){return key(a)<key(b);});
      node.left=split(begin,mid); node.right=split(mid,end);
      nodes[idx]=node;
    }
    return idx;
  }
  Tree(const V*p,int nf,const Tri*f):faces(f,f+nf),order(nf),triangles(nf){
    for(int j=0;j<nf;j++){order[j]=j;triangles[j]=shape(p,faces[j]);}
    split(0,nf);refit(p);
  }
  void smooth(const int* ids,int count){
    weld.assign(ids,ids+count);
    normals.resize(count);
    recompute();
  }
  void recompute(){
    if(normals.empty())return;
    std::fill(normals.begin(),normals.end(),V{});
    for(size_t k=0;k<faces.size();k++){
      const Tri&f=faces[k];
      V n=triangles[k].normal();
      int a=weld[f.i],b=weld[f.j],c=weld[f.k];
      normals[a]=normals[a]+n;
      normals[b]=normals[b]+n;
      normals[c]=normals[c]+n;
    }
  }
  V normal(const Hit &h)const{
    if(normals.empty())return h.normal;
    Tri f=faces[h.id];
    V n=normals[weld[f.i]]*h.bary.x+normals[weld[f.j]]*h.bary.y+normals[weld[f.k]]*h.bary.z;
    return n.len2()<1e-20f?h.normal:n;
  }
  void refit(const V*p){
    for(int i=int(nodes.size())-1;i>=0;i--){
      auto& n=nodes[i]; Box b;
      if(n.left<0){
        for(int j=n.begin;j<n.end;j++){
          int k=order[j];triangles[k]=shape(p,faces[k]);b.add(triangles[k].box());
        }
      }else{b.add(nodes[n.left].box);b.add(nodes[n.right].box);}
      n.box=b;
    }
    recompute();
  }
  void nearest(int id,V q,Hit& best)const{
    const auto& n=nodes[id];
    if(n.left<0){
      for(int j=n.begin;j<n.end;j++){
        int k=order[j];auto s=triangles[k];
        V bary=s.bary(q),point=s.blend(bary),delta=q-point;
        float r=delta.len2();
        if(r<best.d2){
          V norm=s.normal();if(norm.len2()<1.e-25f)continue;
          best={point,norm,bary,r,k};
        }
      }
    }else{
      int a=n.left,b=n.right;
      float da=nodes[a].box.dist2(q),db=nodes[b].box.dist2(q);
      if(da>db){std::swap(da,db);std::swap(a,b);}
      if(da<best.d2)nearest(a,q,best);
      if(db<best.d2)nearest(b,q,best);
    }
  }
  int crossings(int id,V p,V q,V inverse)const{
    const auto& n=nodes[id];
    V a=n.box.lo-p,b=n.box.hi-p;
    V r={a.x*inverse.x,a.y*inverse.y,a.z*inverse.z};
    V s={b.x*inverse.x,b.y*inverse.y,b.z*inverse.z};
    V lo=mmin(r,s),hi=mmax(r,s);
    if(std::max(std::max(lo.x,lo.y),std::max(lo.z,0.f))>
       std::min(std::min(hi.x,hi.y),std::min(hi.z,1.f)))return 0;
    if(n.left>=0)return crossings(n.left,p,q,inverse)+crossings(n.right,p,q,inverse);
    int count=0;
    for(int j=n.begin;j<n.end;j++)count+=triangles[order[j]].pierces(p,q);
    return count;
  }
  bool inside(V p)const{
    auto odd=[&](V d){return crossings(0,p,p+d,{1.f/d.x,1.f/d.y,1.f/d.z})%2==1;};
    bool a=odd({4.11f,.731f,.392f}),b=odd({.495f,4.27f,-.355f});
    return a==b?a:odd({-.349f,.152f,4.51f});
  }
  struct Found {
    std::vector<std::array<int,2>> hits;
    std::vector<size_t> groups;
  };
  void collect(int id, const Shape& s,const Box& bounds,int i,Found& found)const{
    if(found.hits.size()>=100000)return;
    const auto& n=nodes[id];
    if(!bounds.overlaps(n.box))return;
    if(n.left>=0){
      collect(n.left,s,bounds,i,found);collect(n.right,s,bounds,i,found);return;
    }
    size_t start=found.hits.size();
    for(int j=n.begin;j<n.end;j++){
      int k=order[j];
      if(!bounds.overlaps(triangles[k].box()))continue;
      if(s.intersects(triangles[k]))found.hits.push_back({i,k});
    }
    if(found.hits.size()>start)found.groups.push_back(start);
  }
};
}
#ifdef _WIN32
#define BV_API __declspec(dllexport)
#else
#define BV_API
#endif
extern "C" {
BV_API void* bv_create(const V*p,int nf,const Tri*f){return new Tree(p,nf,f);}
BV_API void bv_smooth(Tree*t,const int* ids,int count){t->smooth(ids,count);}
BV_API void bv_refit(Tree*t,const V*p){t->refit(p);}
BV_API void bv_release(Tree*t){delete t;}
BV_API void bv_closest(Tree*t,int n,const V*q,float maxdist,float*gap,V*point,V*normal){
  // The refitted tree is immutable throughout this pass. Each range
  // owns disjoint output rows, including the full-resolution fold check.
  auto range=[=](int begin,int end){
    for(int i=begin;i<std::min(end,n);i++){
      Hit h;h.d2=maxdist*maxdist;
      t->nearest(0,q[i],h);
      if(h.id<0){gap[i]=maxdist;point[i]=q[i];normal[i]={0,0,0};continue;}
      V d=q[i]-h.point;
      V normal0=t->normal(h);
      float g=std::sqrt(h.d2)*(normal0.dot(d)<0?-1.f:1.f);
      // A near-degenerate folded triangle at a shoulder crease can face the
      // wrong way. Establish parity before any contact pushes a point outward.
      if(g<0.f&&!t->normals.empty()&&!t->inside(q[i]))g=-g;
      gap[i]=g;
      point[i]=h.point;
      normal[i]=std::abs(g)<1e-6f?normal0.unit():d*(1.f/g);
    }
  };
#ifdef __APPLE__
  if(n>=512){
    constexpr int block=256;
    dispatch_apply_f((n+block-1)/block,dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),
      &range,[](void* context,size_t i){
        auto& run=*static_cast<decltype(range)*>(context);
        run(int(i)*block,int(i+1)*block);
      });
    return;
  }
#endif
  range(0,n);
}
BV_API int bv_hits(Tree*t,int nf,const V*q,const Tri*f,const int**out){
  constexpr int block=256;
  const int blocks=std::max(1,(nf+block-1)/block);
  std::vector<Tree::Found> found(blocks);
  auto range=[=,&found](int b){
    for(int i=b*block;i<std::min(nf,(b+1)*block);i++){
      Shape s=shape(q,f[i]); t->collect(0,s,s.box(),i,found[b]);
    }
  };
#ifdef __APPLE__
  if(nf>=512){
    dispatch_apply_f(blocks,dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),
      &range,[](void* context,size_t i){
        (*static_cast<decltype(range)*>(context))(int(i));
      });
  }else
#endif
  for(int b=0;b<blocks;b++)range(b);
  t->hits.clear();
  for(const auto& part:found){
    for(size_t g=0;g<part.groups.size()&&t->hits.size()<100000;g++){
      size_t end=g+1<part.groups.size()?part.groups[g+1]:part.hits.size();
      t->hits.insert(t->hits.end(),part.hits.begin()+part.groups[g],part.hits.begin()+end);
    }
    if(t->hits.size()>=100000)break;
  }
  *out=reinterpret_cast<const int*>(t->hits.data());
  return int(t->hits.size());
}
}
