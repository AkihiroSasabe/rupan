type V = [f64; 3];

#[derive(Clone, Copy)]
struct Config {
    width: usize,
    height: usize,
    fx: f64,
    fy: f64,
    cx: f64,
    cy: f64,
    scale: f64,
    max_distance: f64,
    radius: usize,
    plane: bool,
    stride: usize,
}

type Pair = (V, V, V, f64);

struct Correspondences {
    pairs: Vec<Pair>,
    candidates: usize,
}

struct ResultStep {
    weak: bool,
    rotation: [[f64; 3]; 3],
    translation: V,
}

fn sub(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn cross(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn dot(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn point(x: usize, y: usize, z: f64, c: Config) -> V {
    [
        (x as f64 - c.cx) * z / c.fx,
        (y as f64 - c.cy) * z / c.fy,
        z,
    ]
}
fn valid(z: f64) -> bool {
    z.is_finite() && z > 0.0
}

fn normal(depth: &[f32], x: usize, y: usize, c: Config) -> Option<V> {
    if x == 0 || y == 0 || x + 1 >= c.width || y + 1 >= c.height {
        return None;
    }
    let z = depth[y * c.width + x] as f64 * c.scale;
    let coords = [(x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)];
    let mut pts = [[0.0; 3]; 4];
    for (i, (u, v)) in coords.into_iter().enumerate() {
        let d = depth[v * c.width + u] as f64 * c.scale;
        if !valid(d) || (d - z).abs() > c.max_distance {
            return None;
        }
        pts[i] = point(u, v, d, c);
    }
    let n = cross(sub(pts[1], pts[0]), sub(pts[3], pts[2]));
    let len = dot(n, n).sqrt();
    if len < 1e-12 {
        None
    } else {
        Some([n[0] / len, n[1] / len, n[2] / len])
    }
}

fn rotation(w: V) -> [[f64; 3]; 3] {
    let theta = dot(w, w).sqrt();
    let (a, b) = if theta < 1e-8 {
        (1.0, 0.5)
    } else {
        (theta.sin() / theta, (1.0 - theta.cos()) / (theta * theta))
    };
    let k = [[0.0, -w[2], w[1]], [w[2], 0.0, -w[0]], [-w[1], w[0], 0.0]];
    let mut r = [[0.0; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            r[i][j] = if i == j { 1.0 } else { 0.0 };
            r[i][j] += a * k[i][j] + b * (0..3).map(|t| k[i][t] * k[t][j]).sum::<f64>();
        }
    }
    r
}

fn projective_matches(
    cad: &[f32],
    depth: &[f32],
    c: Config,
) -> Result<Correspondences, &'static str> {
    if c.width.checked_mul(c.height) != Some(cad.len())
        || cad.len() != depth.len()
        || c.width < 3
        || c.height < 3
        || !c.fx.is_finite()
        || !c.fy.is_finite()
        || c.fx <= 0.0
        || c.fy <= 0.0
        || !c.scale.is_finite()
        || c.scale <= 0.0
        || !c.max_distance.is_finite()
        || c.max_distance <= 0.0
        || c.stride == 0
        || c.radius > 8
    {
        return Err("invalid input");
    }
    let mut pairs = Vec::new();
    let mut candidates = 0;
    for y in (0..c.height).step_by(c.stride) {
        for x in (0..c.width).step_by(c.stride) {
            let z = cad[y * c.width + x] as f64;
            if !valid(z) {
                continue;
            }
            candidates += 1;
            // CAD深度はWebGLの画素中心で描画され、観測画像は整数画素座標を使う。
            let p = [
                ((x as f64 + 0.5) - c.cx) * z / c.fx,
                ((y as f64 + 0.5) - c.cy) * z / c.fy,
                z,
            ];
            let mut best = c.max_distance * c.max_distance;
            let mut found = None;
            for v in y.saturating_sub(c.radius)..=(y + c.radius).min(c.height - 1) {
                for u in x.saturating_sub(c.radius)..=(x + c.radius).min(c.width - 1) {
                    let d = depth[v * c.width + u] as f64 * c.scale;
                    if !valid(d) {
                        continue;
                    }
                    let q = point(u, v, d, c);
                    let dist = dot(sub(q, p), sub(q, p));
                    if dist >= best {
                        continue;
                    }
                    let n = if c.plane {
                        match normal(depth, u, v, c) {
                            Some(n) => n,
                            None => continue,
                        }
                    } else {
                        [0.0; 3]
                    };
                    best = dist;
                    found = Some((q, n));
                }
            }
            if let Some((q, n)) = found {
                pairs.push((p, q, n, best.sqrt()));
            }
        }
    }
    Ok(Correspondences { pairs, candidates })
}

fn solve_pairs(pairs: &[Pair], plane: bool, max_distance: f64) -> Result<ResultStep, &'static str> {
    if pairs.len() < 12 {
        return Err("too few correspondences");
    }
    let mut center = [0.0; 3];
    for (p, _, _, _) in pairs {
        for i in 0..3 {
            center[i] += p[i] / pairs.len() as f64;
        }
    }
    let size = (pairs
        .iter()
        .map(|(p, _, _, _)| dot(sub(*p, center), sub(*p, center)))
        .sum::<f64>()
        / pairs.len() as f64)
        .sqrt()
        .max(1.0);
    let mut a = [[0.0; 6]; 6];
    let mut b = [0.0; 6];
    for (p, q, n, dist) in pairs {
        let local = sub(*p, center).map(|v| v / size);
        let diff = sub(*q, *p);
        let weight = if *dist <= max_distance / 3.0 {
            1.0
        } else {
            (max_distance / 3.0) / dist
        };
        let axes: &[V] = if plane {
            std::slice::from_ref(n)
        } else {
            &[[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
        };
        for axis in axes {
            let rot = cross(local, *axis);
            let j = [rot[0], rot[1], rot[2], axis[0], axis[1], axis[2]];
            let residual = dot(diff, *axis);
            for i in 0..6 {
                b[i] += weight * j[i] * residual;
                for k in 0..6 {
                    a[i][k] += weight * j[i] * j[k];
                }
            }
        }
    }
    // 測定できない方向の大きな更新を抑えるため、正規化した回転と並進に減衰を加える。
    let diagonal = (0..6).map(|i| a[i][i]).sum::<f64>() / 6.0;
    if diagonal <= 1e-12 {
        return Err("degenerate correspondences");
    }
    let mut weak = false;
    let mut probe = a;
    for i in 0..6 {
        let pivot = (i..6)
            .max_by(|&x, &y| probe[x][i].abs().total_cmp(&probe[y][i].abs()))
            .unwrap();
        probe.swap(i, pivot);
        if probe[i][i].abs() < diagonal * 1e-5 {
            weak = true;
            continue;
        }
        for row in i + 1..6 {
            let f = probe[row][i] / probe[i][i];
            for col in i..6 {
                probe[row][col] -= f * probe[i][col];
            }
        }
    }
    for i in 0..6 {
        a[i][i] += diagonal * 1e-5;
    }
    for i in 0..6 {
        let pivot = (i..6)
            .max_by(|&x, &y| a[x][i].abs().total_cmp(&a[y][i].abs()))
            .unwrap();
        a.swap(i, pivot);
        b.swap(i, pivot);
        if a[i][i].abs() < 1e-12 {
            return Err("singular system");
        }
        for row in i + 1..6 {
            let f = a[row][i] / a[i][i];
            for col in i..6 {
                a[row][col] -= f * a[i][col];
            }
            b[row] -= f * b[i];
        }
    }
    let mut x = [0.0; 6];
    for i in (0..6).rev() {
        x[i] = (b[i] - (i + 1..6).map(|j| a[i][j] * x[j]).sum::<f64>()) / a[i][i];
    }
    let w = [x[0] / size, x[1] / size, x[2] / size];
    let displacement = [x[3], x[4], x[5]];
    if !x.iter().all(|v| v.is_finite())
        || dot(w, w).sqrt() > 0.26
        || dot(displacement, displacement).sqrt() > max_distance
    {
        return Err("unstable update");
    }
    let r = rotation(w);
    let mut t = displacement;
    for i in 0..3 {
        t[i] += center[i] - dot(r[i], center);
    }
    Ok(ResultStep {
        weak,
        rotation: r,
        translation: t,
    })
}

// WasmとJavaScriptの間で共有する配列を確保する。
#[unsafe(no_mangle)]
pub extern "C" fn icp_alloc(length: usize) -> *mut f32 {
    let mut data = vec![0.0f32; length].into_boxed_slice();
    let ptr = data.as_mut_ptr();
    std::mem::forget(data);
    ptr
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn icp_free(ptr: *mut f32, length: usize) {
    if !ptr.is_null() {
        unsafe {
            drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
                ptr, length,
            )))
        };
    }
}
// 結果は状態、対応数、候補数、距離RMSE、弱拘束フラグ、回転行列、並進の順に返す。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn icp_step(
    cad: *const f32,
    depth: *const f32,
    cfg: *const f64,
    out: *mut f64,
) {
    let cfg = unsafe { std::slice::from_raw_parts(cfg, 11) };
    let output = unsafe { std::slice::from_raw_parts_mut(out, 17) };
    let c = Config {
        width: cfg[0] as usize,
        height: cfg[1] as usize,
        fx: cfg[2],
        fy: cfg[3],
        cx: cfg[4],
        cy: cfg[5],
        scale: cfg[6],
        max_distance: cfg[7],
        radius: cfg[8] as usize,
        plane: cfg[9] != 0.0,
        stride: cfg[10] as usize,
    };
    let Some(length) = c.width.checked_mul(c.height) else {
        output[0] = -1.0;
        return;
    };
    let cad = unsafe { std::slice::from_raw_parts(cad, length) };
    let depth = unsafe { std::slice::from_raw_parts(depth, length) };
    write_result(
        output,
        projective_matches(cad, depth, c),
        c.plane,
        c.max_distance,
    );
}

fn write_result(
    output: &mut [f64],
    matches: Result<Correspondences, &'static str>,
    plane: bool,
    max_distance: f64,
) {
    output.fill(0.0);
    let Ok(Correspondences { pairs, candidates }) = matches else {
        output[0] = -1.0;
        return;
    };
    // 姿勢を更新できない場合でも、この姿勢で測定した対応数と距離を返す。
    output[1] = pairs.len() as f64;
    output[2] = candidates as f64;
    output[3] = if pairs.is_empty() {
        f64::NAN
    } else {
        let sum_sq = pairs.iter().map(|pair| pair.3 * pair.3).sum::<f64>();
        (sum_sq / pairs.len() as f64).sqrt()
    };
    match solve_pairs(&pairs, plane, max_distance) {
        Ok(result) => {
            output[4] = if result.weak { 1.0 } else { 0.0 };
            for i in 0..3 {
                for j in 0..3 {
                    output[5 + i * 3 + j] = result.rotation[i][j];
                }
                output[14 + i] = result.translation[i];
            }
        }
        Err(message) => {
            output[0] = match message {
                "too few correspondences" => -2.0,
                "unstable update" => -3.0,
                "degenerate correspondences" | "singular system" => -4.0,
                _ => -1.0,
            }
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn icp_alloc64(length: usize) -> *mut f64 {
    let mut data = vec![0.0f64; length].into_boxed_slice();
    let ptr = data.as_mut_ptr();
    std::mem::forget(data);
    ptr
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn icp_free64(ptr: *mut f64, length: usize) {
    if !ptr.is_null() {
        unsafe {
            drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
                ptr, length,
            )))
        };
    }
}

#[derive(Clone, Copy)]
struct Sample {
    point: V,
    normal: V,
}
struct Node {
    sample: usize,
    axis: usize,
    left: Option<usize>,
    right: Option<usize>,
}
fn build_tree(
    indices: &mut [usize],
    samples: &[Sample],
    nodes: &mut Vec<Node>,
    depth: usize,
) -> Option<usize> {
    if indices.is_empty() {
        return None;
    }
    let axis = depth % 3;
    let middle = indices.len() / 2;
    indices.select_nth_unstable_by(middle, |&a, &b| {
        samples[a].point[axis].total_cmp(&samples[b].point[axis])
    });
    let (left, rest) = indices.split_at_mut(middle);
    let (head, right) = rest.split_at_mut(1);
    let node = nodes.len();
    nodes.push(Node {
        sample: head[0],
        axis,
        left: None,
        right: None,
    });
    let l = build_tree(left, samples, nodes, depth + 1);
    let r = build_tree(right, samples, nodes, depth + 1);
    nodes[node].left = l;
    nodes[node].right = r;
    Some(node)
}
fn nearest(
    index: Option<usize>,
    nodes: &[Node],
    samples: &[Sample],
    query: V,
    best: &mut (f64, Option<usize>),
) {
    let Some(index) = index else {
        return;
    };
    let node = &nodes[index];
    let sample = samples[node.sample];
    let diff = sub(query, sample.point);
    let distance = dot(diff, diff);
    if distance < best.0 {
        *best = (distance, Some(node.sample));
    }
    let delta = diff[node.axis];
    let (near, far) = if delta < 0.0 {
        (node.left, node.right)
    } else {
        (node.right, node.left)
    };
    nearest(near, nodes, samples, query, best);
    if delta * delta < best.0 {
        nearest(far, nodes, samples, query, best);
    }
}

fn full_matches(
    cad: &[f32],
    cloud: &[f32],
    pose: &[f64],
    scale: f64,
    max_distance: f64,
) -> Result<Correspondences, &'static str> {
    if cad.len() % 6 != 0
        || cloud.len() % 3 != 0
        || cad.len() < 72
        || pose.len() != 12
        || !scale.is_finite()
        || scale <= 0.0
        || !max_distance.is_finite()
        || max_distance <= 0.0
        || !pose.iter().all(|v| v.is_finite())
    {
        return Err("invalid input");
    }
    let mut samples = Vec::with_capacity(cad.len() / 6);
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    for data in cad.chunks_exact(6) {
        let p = [data[0] as f64, data[1] as f64, data[2] as f64];
        let n = [data[3] as f64, data[4] as f64, data[5] as f64];
        let mut transformed = [0.0; 3];
        let mut normal = [0.0; 3];
        for i in 0..3 {
            transformed[i] =
                pose[9 + i] + pose[i * 3] * p[0] + pose[i * 3 + 1] * p[1] + pose[i * 3 + 2] * p[2];
            normal[i] = pose[i * 3] * n[0] + pose[i * 3 + 1] * n[1] + pose[i * 3 + 2] * n[2];
            min[i] = min[i].min(transformed[i]);
            max[i] = max[i].max(transformed[i]);
        }
        if transformed
            .iter()
            .chain(normal.iter())
            .all(|v| v.is_finite())
        {
            samples.push(Sample {
                point: transformed,
                normal,
            });
        }
    }
    if samples.len() < 12 {
        return Err("invalid input");
    }
    let mut indices = (0..samples.len()).collect::<Vec<_>>();
    let mut nodes = Vec::with_capacity(samples.len());
    let root = build_tree(&mut indices, &samples, &mut nodes, 0);
    let inside = |q: V| {
        (0..3).all(|i| {
            q[i].is_finite() && q[i] >= min[i] - max_distance && q[i] <= max[i] + max_distance
        })
    };
    let count = cloud
        .chunks_exact(3)
        .filter(|v| {
            inside([
                v[0] as f64 * scale,
                v[1] as f64 * scale,
                v[2] as f64 * scale,
            ])
        })
        .count();
    let stride = count.div_ceil(30000).max(1);
    let mut pairs = Vec::new();
    let mut seen = 0;
    let mut candidates = 0;
    for v in cloud.chunks_exact(3) {
        let q = [
            v[0] as f64 * scale,
            v[1] as f64 * scale,
            v[2] as f64 * scale,
        ];
        if !inside(q) {
            continue;
        }
        seen += 1;
        if (seen - 1) % stride != 0 {
            continue;
        }
        candidates += 1;
        let mut best = (max_distance * max_distance, None);
        nearest(root, &nodes, &samples, q, &mut best);
        if let Some(index) = best.1 {
            let sample = samples[index];
            pairs.push((sample.point, q, sample.normal, best.0.sqrt()));
        }
    }
    Ok(Correspondences { pairs, candidates })
}

// 全周囲点群では観測点からCAD表面の最近傍を探し、非重複のCAD面を無理に対応させない。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn icp_full_step(
    cad: *const f32,
    cad_len: usize,
    cloud: *const f32,
    cloud_len: usize,
    config: *const f64,
    out: *mut f64,
) {
    let cad = unsafe { std::slice::from_raw_parts(cad, cad_len) };
    let cloud = unsafe { std::slice::from_raw_parts(cloud, cloud_len) };
    let config = unsafe { std::slice::from_raw_parts(config, 15) };
    let output = unsafe { std::slice::from_raw_parts_mut(out, 17) };
    write_result(
        output,
        full_matches(cad, cloud, &config[..12], config[12], config[13]),
        config[14] != 0.0,
        config[13],
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn step(cad: &[f32], depth: &[f32], c: Config) -> Result<ResultStep, &'static str> {
        let matches = projective_matches(cad, depth, c)?;
        solve_pairs(&matches.pairs, c.plane, c.max_distance)
    }

    #[test]
    fn full_surface_aligns_points_from_both_sides_and_ignores_distant_background() {
        let mut cad = Vec::new();
        let mut cloud = Vec::new();
        for z in [0.0f32, -40.0] {
            for y in -10..10 {
                for x in -10..10 {
                    cad.extend_from_slice(&[x as f32, y as f32, z, 0.0, 0.0, 1.0]);
                    cloud.extend_from_slice(&[x as f32, y as f32, z + 105.0]);
                }
            }
        }
        cloud.extend_from_slice(&[10000.0, 0.0, 0.0]);
        let pose = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 100.0];
        let matches = full_matches(&cad, &cloud, &pose, 1.0, 10.0).unwrap();
        assert_eq!(matches.pairs.len(), 800);
        assert_eq!(matches.candidates, 800);
        for plane in [false, true] {
            let result = solve_pairs(&matches.pairs, plane, 10.0).unwrap();
            assert!((result.translation[2] - 5.0).abs() < 0.02);
        }
    }
    fn config(plane: bool) -> Config {
        Config {
            width: 64,
            height: 64,
            fx: 100.0,
            fy: 100.0,
            cx: 32.0,
            cy: 32.0,
            scale: 1.0,
            max_distance: 30.0,
            radius: 1,
            plane,
            stride: 1,
        }
    }
    #[test]
    fn fits_translation_on_plane() {
        for plane in [false, true] {
            let c = config(plane);
            let cad = vec![100.0; c.width * c.height];
            let depth = vec![105.0; cad.len()];
            let result = step(&cad, &depth, c).unwrap();
            assert!((result.translation[2] - 5.0).abs() < 0.02);
            if plane {
                assert!(result.weak);
            }
        }
    }
    #[test]
    fn plane_corrects_tilt_and_detects_underconstrained_plane() {
        let c = config(true);
        let cad = vec![100.0; c.width * c.height];
        let depth = (0..c.height)
            .flat_map(|_| (0..c.width).map(|x| (105.0 + (x as f64 - 32.0) * 0.05) as f32))
            .collect::<Vec<_>>();
        let result = step(&cad, &depth, c).unwrap();
        assert!(result.rotation[2][0] > 0.01, "{:?}", result.rotation);
        assert!((result.translation[2] - 5.0).abs() < 0.2);
        assert!(result.weak);
    }
    #[test]
    fn missing_or_distant_depth_is_not_a_match() {
        let c = config(false);
        let cad = vec![100.0; c.width * c.height];
        assert!(step(&cad, &vec![0.0; cad.len()], c).is_err());
        assert!(step(&cad, &vec![200.0; cad.len()], c).is_err());
    }
    #[test]
    fn robust_weight_reduces_the_influence_of_nearby_outliers() {
        let mut c = config(false);
        c.radius = 0;
        let cad = vec![100.0; c.width * c.height];
        let mut depth = vec![105.0; cad.len()];
        for y in 0..c.height {
            for x in 0..c.width {
                if x < 3 || x >= c.width - 3 {
                    depth[y * c.width + x] = 120.0;
                }
            }
        }
        let result = step(&cad, &depth, c).unwrap();
        assert!(
            result.translation[2] > 5.0 && result.translation[2] < 6.0,
            "{}",
            result.translation[2]
        );
    }
    #[test]
    fn plane_rejects_missing_neighbors() {
        let c = config(true);
        let cad = vec![100.0; c.width * c.height];
        let depth = (0..cad.len())
            .map(|i| if i % 2 == 0 { 100.0 } else { 0.0 })
            .collect::<Vec<_>>();
        assert!(step(&cad, &depth, c).is_err());
    }
}
