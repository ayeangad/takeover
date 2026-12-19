;; takeover: the three inner loops of the small model, in WebAssembly SIMD (float32, 4 lanes).
;; Assembled into src/kernels.wasm.js by tools/build_kernels.mjs. src/kernels.js holds a plain-JS
;; version that does the same float32 operations in the same order, so both give identical bits.
;; Rows are 384 floats (1536 bytes). Author: Angad Sankhla
(module
  (import "env" "memory" (memory 20))      ;; created by src/kernels.js, sized for what the engine needs

  ;; dot product of two 384-float rows. 16 partial sums (4 vectors of 4), combined as
  ;; ((s0+s1)+(s2+s3)) lane-wise, then (l0+l1)+(l2+l3).
  (func $dot (param $a i32) (param $b i32) (result f32)
    (local $s0 v128) (local $s1 v128) (local $s2 v128) (local $s3 v128) (local $end i32)
    (local.set $end (i32.add (local.get $a) (i32.const 1536)))
    (loop $l
      (local.set $s0 (f32x4.add (local.get $s0) (f32x4.mul (v128.load (local.get $a)) (v128.load (local.get $b)))))
      (local.set $s1 (f32x4.add (local.get $s1) (f32x4.mul (v128.load offset=16 (local.get $a)) (v128.load offset=16 (local.get $b)))))
      (local.set $s2 (f32x4.add (local.get $s2) (f32x4.mul (v128.load offset=32 (local.get $a)) (v128.load offset=32 (local.get $b)))))
      (local.set $s3 (f32x4.add (local.get $s3) (f32x4.mul (v128.load offset=48 (local.get $a)) (v128.load offset=48 (local.get $b)))))
      (local.set $a (i32.add (local.get $a) (i32.const 64)))
      (local.set $b (i32.add (local.get $b) (i32.const 64)))
      (br_if $l (i32.lt_u (local.get $a) (local.get $end))))
    (local.set $s0 (f32x4.add (f32x4.add (local.get $s0) (local.get $s1)) (f32x4.add (local.get $s2) (local.get $s3))))
    (f32.add
      (f32.add (f32x4.extract_lane 0 (local.get $s0)) (f32x4.extract_lane 1 (local.get $s0)))
      (f32.add (f32x4.extract_lane 2 (local.get $s0)) (f32x4.extract_lane 3 (local.get $s0)))))

  ;; z[k] = W[k] . x + b[k] for the na intents listed in act (i32 ids)
  (func (export "logits") (param $W i32) (param $b i32) (param $x i32) (param $z i32) (param $act i32) (param $na i32)
    (local $k i32) (local $end i32)
    (local.set $end (i32.add (local.get $act) (i32.shl (local.get $na) (i32.const 2))))
    (block $done
      (loop $l
        (br_if $done (i32.ge_u (local.get $act) (local.get $end)))
        (local.set $k (i32.load (local.get $act)))
        (f32.store
          (i32.add (local.get $z) (i32.shl (local.get $k) (i32.const 2)))
          (f32.add
            (call $dot (i32.add (local.get $W) (i32.mul (local.get $k) (i32.const 1536))) (local.get $x))
            (f32.load (i32.add (local.get $b) (i32.shl (local.get $k) (i32.const 2))))))
        (local.set $act (i32.add (local.get $act) (i32.const 4)))
        (br $l))))

  ;; largest dot product of x with the n rows of store; -1 when n = 0 (both sides are unit vectors: a cosine)
  (func (export "maxDot") (param $x i32) (param $store i32) (param $n i32) (result f32)
    (local $best f32) (local $d f32) (local $end i32)
    (local.set $best (f32.const -1))
    (local.set $end (i32.add (local.get $store) (i32.mul (local.get $n) (i32.const 1536))))
    (block $done
      (loop $l
        (br_if $done (i32.ge_u (local.get $store) (local.get $end)))
        (local.set $d (call $dot (local.get $store) (local.get $x)))
        (if (f32.gt (local.get $d) (local.get $best)) (then (local.set $best (local.get $d))))
        (local.set $store (i32.add (local.get $store) (i32.const 1536)))
        (br $l)))
    (local.get $best))

  ;; g[0..384) = sum over the B rows of X of G[i * stride + k] * X[i], rows taken in order, zero coefficients skipped
  (func (export "gradRow") (param $g i32) (param $G i32) (param $stride i32) (param $X i32) (param $B i32)
    (local $i i32) (local $c f32) (local $cv v128) (local $p i32) (local $x i32) (local $end i32)
    (local.set $end (i32.add (local.get $g) (i32.const 1536)))
    (local.set $p (local.get $g))
    (loop $z
      (v128.store (local.get $p) (v128.const i32x4 0 0 0 0))
      (local.set $p (i32.add (local.get $p) (i32.const 16)))
      (br_if $z (i32.lt_u (local.get $p) (local.get $end))))
    (block $done
      (loop $rows
        (br_if $done (i32.ge_u (local.get $i) (local.get $B)))
        (local.set $c (f32.load (local.get $G)))
        (if (f32.ne (local.get $c) (f32.const 0))
          (then
            (local.set $cv (f32x4.splat (local.get $c)))
            (local.set $p (local.get $g))
            (local.set $x (local.get $X))
            (loop $d
              (v128.store (local.get $p) (f32x4.add (v128.load (local.get $p)) (f32x4.mul (local.get $cv) (v128.load (local.get $x)))))
              (v128.store offset=16 (local.get $p) (f32x4.add (v128.load offset=16 (local.get $p)) (f32x4.mul (local.get $cv) (v128.load offset=16 (local.get $x)))))
              (v128.store offset=32 (local.get $p) (f32x4.add (v128.load offset=32 (local.get $p)) (f32x4.mul (local.get $cv) (v128.load offset=32 (local.get $x)))))
              (v128.store offset=48 (local.get $p) (f32x4.add (v128.load offset=48 (local.get $p)) (f32x4.mul (local.get $cv) (v128.load offset=48 (local.get $x)))))
              (local.set $p (i32.add (local.get $p) (i32.const 64)))
              (local.set $x (i32.add (local.get $x) (i32.const 64)))
              (br_if $d (i32.lt_u (local.get $p) (local.get $end))))))
        (local.set $G (i32.add (local.get $G) (i32.shl (local.get $stride) (i32.const 2))))
        (local.set $X (i32.add (local.get $X) (i32.const 1536)))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $rows))))

  ;; one Adam step on a 384-float row, in the pilot's operation order:
  ;;   m += c1 * (g - m);  v += c2 * (g*g - v);  w -= (a * m) / (sqrt(v) + eps)
  (func (export "adamRow") (param $w i32) (param $m i32) (param $v i32) (param $g i32)
        (param $a f32) (param $c1 f32) (param $c2 f32) (param $eps f32)
    (local $end i32) (local $gv v128) (local $mv v128) (local $vv v128)
    (local $av v128) (local $c1v v128) (local $c2v v128) (local $ev v128)
    (local.set $av (f32x4.splat (local.get $a)))
    (local.set $c1v (f32x4.splat (local.get $c1)))
    (local.set $c2v (f32x4.splat (local.get $c2)))
    (local.set $ev (f32x4.splat (local.get $eps)))
    (local.set $end (i32.add (local.get $g) (i32.const 1536)))
    (loop $l
      (local.set $gv (v128.load (local.get $g)))
      (local.set $mv (v128.load (local.get $m)))
      (local.set $mv (f32x4.add (local.get $mv) (f32x4.mul (local.get $c1v) (f32x4.sub (local.get $gv) (local.get $mv)))))
      (v128.store (local.get $m) (local.get $mv))
      (local.set $vv (v128.load (local.get $v)))
      (local.set $vv (f32x4.add (local.get $vv) (f32x4.mul (local.get $c2v) (f32x4.sub (f32x4.mul (local.get $gv) (local.get $gv)) (local.get $vv)))))
      (v128.store (local.get $v) (local.get $vv))
      (v128.store (local.get $w)
        (f32x4.sub (v128.load (local.get $w))
          (f32x4.div (f32x4.mul (local.get $av) (local.get $mv)) (f32x4.add (f32x4.sqrt (local.get $vv)) (local.get $ev)))))
      (local.set $g (i32.add (local.get $g) (i32.const 16)))
      (local.set $m (i32.add (local.get $m) (i32.const 16)))
      (local.set $v (i32.add (local.get $v) (i32.const 16)))
      (local.set $w (i32.add (local.get $w) (i32.const 16)))
      (br_if $l (i32.lt_u (local.get $g) (local.get $end)))))
)
