from pathlib import Path
import numpy as np
from PIL import Image
from scipy.spatial import cKDTree


def load_square_image(path: Path | str, size: int) -> np.ndarray:
    """Center-crops an image to a square and resizes it to (size, size, 3)."""
    img = Image.open(path).convert("RGB")
    w, h = img.size
    side = min(w, h)
    left = (w - side) // 2
    top = (h - side) // 2
    img = img.crop((left, top, left + side, top + side))
    img = img.resize((size, size), Image.Resampling.LANCZOS)
    return np.asarray(img, dtype=np.float32)


def rgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    """Converts sRGB [0, 255] array of shape (..., 3) to CIE L*a*b*."""
    srgb = np.clip(rgb / 255.0, 0.0, 1.0)
    linear = np.where(
        srgb > 0.04045,
        ((srgb + 0.055) / 1.055) ** 2.4,
        srgb / 12.92,
    )
    r, g, b = linear[..., 0], linear[..., 1], linear[..., 2]
    x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
    y = (0.2126729 * r + 0.7151522 * g + 0.0721750 * b) / 1.00000
    z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883

    xyz = np.stack([x, y, z], axis=-1)
    epsilon = 216.0 / 24389.0
    kappa = 24389.0 / 27.0
    f = np.where(xyz > epsilon, np.cbrt(xyz), (kappa * xyz + 16.0) / 116.0)

    L = 116.0 * f[..., 1] - 16.0
    a = 500.0 * (f[..., 0] - f[..., 1])
    b_val = 200.0 * (f[..., 1] - f[..., 2])
    return np.stack([L, a, b_val], axis=-1).astype(np.float32)


def compute_structural_weights(target_rgb: np.ndarray, edge_boost: float = 8.0) -> np.ndarray:
    """Focuses pixel movement on recognizable contours while leaving flat areas calm."""
    gray = (
        0.299 * target_rgb[..., 0]
        + 0.587 * target_rgb[..., 1]
        + 0.114 * target_rgb[..., 2]
    )
    padded = np.pad(gray, 1, mode="edge")
    gx = (
        -padded[:-2, :-2] + padded[:-2, 2:]
        - 2.0 * padded[1:-1, :-2] + 2.0 * padded[1:-1, 2:]
        - padded[2:, :-2] + padded[2:, 2:]
    )
    gy = (
        -padded[:-2, :-2] - 2.0 * padded[:-2, 1:-1] - padded[:-2, 2:]
        + padded[2:, :-2] + 2.0 * padded[2:, 1:-1] + padded[2:, 2:]
    )
    grad = np.hypot(gx, gy)
    grad_norm = grad / (grad.max() + 1e-6)
    feature_map = grad_norm ** 0.75
    return (0.25 + edge_boost * feature_map).ravel().astype(np.float32)


def solve_minimal_shift(
    src_rgb: np.ndarray,
    dst_rgb: np.ndarray,
    proximity_weight: float = 2.5,
    edge_boost: float = 8.0,
    max_travel_ratio: float = 0.25,
    min_gain: float = 15.0,
    iterations: int = 2_500_000,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray]:
    """Starts from the untouched source image and swaps only the minimum pixels needed."""
    rng = np.random.default_rng(seed)
    h, w, _ = src_rgb.shape
    n = h * w

    src_lab = rgb_to_lab(src_rgb).reshape(n, 3)
    dst_lab = rgb_to_lab(dst_rgb).reshape(n, 3)
    weights = compute_structural_weights(dst_rgb, edge_boost=edge_boost)

    yy, xx = np.meshgrid(np.arange(h), np.arange(w), indexing="ij")
    grid_xy = np.stack([xx.ravel(), yy.ravel()], axis=1).astype(np.float32)
    coords = grid_xy * (100.0 / max(h, 1))

    slot_to_src = np.arange(n, dtype=np.int32)
    max_travel_px = w * max_travel_ratio

    def pair_cost(src_idx: np.ndarray, slot_idx: np.ndarray) -> np.ndarray:
        c_err = weights[slot_idx] * np.sum((src_lab[src_idx] - dst_lab[slot_idx]) ** 2, axis=1)
        p_err = np.sum((coords[src_idx] - coords[slot_idx]) ** 2, axis=1)
        return c_err + proximity_weight * p_err

    batch_size = 10_000
    num_batches = iterations // batch_size
    start_radius = max(3, int(max_travel_px))

    for b in range(num_batches):
        progress = b / max(num_batches - 1, 1)
        search_radius = max(1, int(start_radius * (1.0 - progress) ** 1.3))

        slot_a = rng.integers(0, n, size=batch_size)
        ax, ay = slot_a % w, slot_a // w

        dx = rng.integers(-search_radius, search_radius + 1, size=batch_size)
        dy = rng.integers(-search_radius, search_radius + 1, size=batch_size)
        bx = np.clip(ax + dx, 0, w - 1)
        by = np.clip(ay + dy, 0, h - 1)
        slot_b = by * w + bx

        valid = slot_a != slot_b
        slot_a, slot_b = slot_a[valid], slot_b[valid]
        counts = np.bincount(np.concatenate([slot_a, slot_b]), minlength=n)
        disjoint = (counts[slot_a] == 1) & (counts[slot_b] == 1)
        slot_a, slot_b = slot_a[disjoint], slot_b[disjoint]

        src_a = slot_to_src[slot_a]
        src_b = slot_to_src[slot_b]

        dist_a_to_b = np.linalg.norm(grid_xy[src_a] - grid_xy[slot_b], axis=1)
        dist_b_to_a = np.linalg.norm(grid_xy[src_b] - grid_xy[slot_a], axis=1)
        within_leash = (dist_a_to_b <= max_travel_px) & (dist_b_to_a <= max_travel_px)

        slot_a, slot_b = slot_a[within_leash], slot_b[within_leash]
        src_a, src_b = src_a[within_leash], src_b[within_leash]

        current = pair_cost(src_a, slot_a) + pair_cost(src_b, slot_b)
        swapped = pair_cost(src_a, slot_b) + pair_cost(src_b, slot_a)

        improve = (current - swapped) > min_gain
        slot_to_src[slot_a[improve]] = src_b[improve]
        slot_to_src[slot_b[improve]] = src_a[improve]

    moved_mask = slot_to_src != np.arange(n)
    pct_moved = 100.0 * np.mean(moved_mask)
    travel_dists = np.linalg.norm(grid_xy[slot_to_src] - grid_xy, axis=1)
    avg_dist = float(np.mean(travel_dists[moved_mask])) if np.any(moved_mask) else 0.0
    print(f"Pixels moved: {pct_moved:.1f}% | Avg distance of moved pixels: {avg_dist:.2f} px")

    out = src_rgb.reshape(n, 3)[slot_to_src].reshape(h, w, 3).astype(np.uint8)
    return out, slot_to_src


def render_physics_morph_gif(
    src_rgb: np.ndarray,
    slot_to_src: np.ndarray,
    output_path: Path | str,
    sim_steps: int = 360,
    substeps: int = 2,
    repulsion_radius: float = 1.15,
    repulsion_strength: float = 0.25,
    attraction_strength: float = 0.012,
    damping: float = 0.86,
    hold_seconds: float = 2.0,
    include_reverse: bool = True,
    upscale: int = 4,
    fps: int = 24,
) -> None:
    """Simulates slow-motion particle physics while keeping unmoved background pixels anchored."""
    h, w, _ = src_rgb.shape
    n = h * w
    out_h, out_w = h * upscale, w * upscale

    src_to_slot = np.empty_like(slot_to_src)
    src_to_slot[slot_to_src] = np.arange(n)

    idx = np.arange(n)
    start_pos = np.stack([idx % w, idx // w], axis=1).astype(np.float32)
    target_pos = np.stack([src_to_slot % w, src_to_slot // w], axis=1).astype(np.float32)
    colors = src_rgb.reshape(n, 3).astype(np.uint8)

    is_moving = src_to_slot != idx
    moving_indices = np.where(is_moving)[0]

    rng = np.random.default_rng(123)
    vel = np.zeros((n, 2), dtype=np.float32)
    vel[moving_indices] = rng.normal(0.0, 0.05, size=(len(moving_indices), 2)).astype(np.float32)
    pos = start_pos.copy()

    def simulate_leg(goal_pos: np.ndarray) -> list[Image.Image]:
        nonlocal pos, vel
        leg_frames: list[Image.Image] = []

        for step in range(sim_steps):
            progress = step / max(sim_steps - 1, 1)
            repel_scale = max(0.0, 1.0 - max(0.0, (progress - 0.78) / 0.22))
            attract_scale = attraction_strength * (0.4 + 3.5 * (progress ** 2))

            for _ in range(substeps):
                force = (goal_pos - pos) * attract_scale

                if repel_scale > 0.01 and len(moving_indices) > 1:
                    tree = cKDTree(pos)
                    pairs = tree.query_pairs(r=repulsion_radius, output_type="ndarray")
                    if len(pairs) > 0:
                        i_idx, j_idx = pairs[:, 0], pairs[:, 1]
                        delta = pos[i_idx] - pos[j_idx]
                        dist = np.linalg.norm(delta, axis=1, keepdims=True)
                        zero_mask = dist[:, 0] < 1e-5
                        if np.any(zero_mask):
                            delta[zero_mask] = rng.normal(0.0, 1e-3, size=(np.sum(zero_mask), 2))
                            dist = np.linalg.norm(delta, axis=1, keepdims=True)

                        overlap = np.maximum(0.0, repulsion_radius - dist)
                        push = (delta / dist) * (repulsion_strength * repel_scale * overlap)
                        np.add.at(force, i_idx, push)
                        np.add.at(force, j_idx, -push)

                vel[moving_indices] = (vel[moving_indices] + force[moving_indices]) * damping
                pos[moving_indices] += vel[moving_indices]
                pos[:, 0] = np.clip(pos[:, 0], 0.0, w - 1.0)
                pos[:, 1] = np.clip(pos[:, 1], 0.0, h - 1.0)

            speed = np.sum(vel ** 2, axis=1)
            order = np.argsort(speed)
            px = np.clip(np.rint(pos[order, 0] * upscale).astype(np.int32), 0, out_w - upscale)
            py = np.clip(np.rint(pos[order, 1] * upscale).astype(np.int32), 0, out_h - upscale)

            canvas = np.zeros((out_h, out_w, 3), dtype=np.uint8)
            sorted_colors = colors[order]
            for oy in range(upscale):
                for ox in range(upscale):
                    canvas[py + oy, px + ox] = sorted_colors

            leg_frames.append(Image.fromarray(canvas))

        pos[:] = goal_pos
        vel[:] = 0.0
        final_px = np.rint(goal_pos[:, 0] * upscale).astype(np.int32)
        final_py = np.rint(goal_pos[:, 1] * upscale).astype(np.int32)
        final_canvas = np.zeros((out_h, out_w, 3), dtype=np.uint8)
        for oy in range(upscale):
            for ox in range(upscale):
                final_canvas[final_py + oy, final_px + ox] = colors
        leg_frames.append(Image.fromarray(final_canvas))
        return leg_frames

    hold_count = max(1, int(hold_seconds * fps))
    forward_frames = simulate_leg(target_pos)
    all_frames = [forward_frames[0]] * hold_count + forward_frames + [forward_frames[-1]] * hold_count

    if include_reverse:
        vel[moving_indices] = rng.normal(0.0, 0.05, size=(len(moving_indices), 2)).astype(np.float32)
        reverse_frames = simulate_leg(start_pos)
        all_frames += reverse_frames + [reverse_frames[-1]] * hold_count

    all_frames[0].save(
        output_path,
        save_all=True,
        append_images=all_frames[1:],
        duration=int(1000 / fps),
        loop=0,
        optimize=False,
    )


if __name__ == "__main__":
    FOLDER = Path(__file__).resolve().parent
    SIZE = 128

    # Make sure these two filenames match the images inside your AnythingAlgo folder
    source_img = load_square_image(FOLDER / "test.jpg", SIZE)
    target_img = load_square_image(FOLDER / "test1.jpg", SIZE)

    print("1/2 Solving minimal-pixel, minimal-distance assignment...")
    result, mapping = solve_minimal_shift(
        source_img,
        target_img,
        proximity_weight=2.5,
        edge_boost=8.0,
        max_travel_ratio=0.25,
        min_gain=15.0,
        iterations=2_500_000,
    )
    Image.fromarray(result).save(FOLDER / "rearranged_output.png")

    print("2/2 Rendering slow-motion physics morph GIF...")
    render_physics_morph_gif(
        source_img,
        mapping,
        FOLDER / "physics_morph.gif",
        sim_steps=360,
        attraction_strength=0.012,
        include_reverse=True,
        upscale=4,
        fps=24,
    )
    print("Done! Saved rearranged_output.png and physics_morph.gif")