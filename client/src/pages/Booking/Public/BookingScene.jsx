import { useEffect, useRef } from "react";
import * as THREE from "three";

// A slowly turning globe of connected points: many people, one community
function BookingScene({ dark }) {
    const mount = useRef(null);

    useEffect(() => {
        const el = mount.current;
        let renderer;
        try {
            renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
        } catch {
            return undefined;
        }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        el.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 50);
        camera.position.z = 7;
        const world = new THREE.Group();
        scene.add(world);

        const N = 150;
        const nodes = Array.from({ length: N }, (_, i) => {
            const y = 1 - (i / (N - 1)) * 2;
            const r = Math.sqrt(1 - y * y);
            const a = i * 2.39996;
            return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r).multiplyScalar(2.3);
        });
        const links = nodes.flatMap((a, i) =>
            nodes.slice(i + 1).filter((b) => a.distanceTo(b) < 0.75).flatMap((b) => [a, b])
        );

        const dotGeometry = new THREE.BufferGeometry().setFromPoints(nodes);
        const dots = new THREE.PointsMaterial({ color: dark ? 0xdfc38f : 0x8a6220, size: 0.085 });
        const lineGeometry = new THREE.BufferGeometry().setFromPoints(links);
        const lines = new THREE.LineBasicMaterial({
            color: dark ? 0x68b7a4 : 0x1f6b5e, transparent: true, opacity: 0.35
        });
        world.add(new THREE.Points(dotGeometry, dots), new THREE.LineSegments(lineGeometry, lines));

        // two orbit rings and a dusting of light to fill the space around the globe
        const ringGeometry = new THREE.BufferGeometry().setFromPoints(
            Array.from({ length: 220 }, (_, i) => {
                const a = (i / 220) * Math.PI * 2;
                return new THREE.Vector3(Math.cos(a) * 2.75, 0, Math.sin(a) * 2.75);
            })
        );
        const ringInk = new THREE.PointsMaterial({ color: dark ? 0xdfc38f : 0x8a6220, size: 0.035 });
        const rings = [0.35, -0.6].map((angle) => {
            const ring = new THREE.Points(ringGeometry, ringInk);
            ring.rotation.set(angle, 0, angle / 2);
            scene.add(ring);
            return ring;
        });
        const dustGeometry = new THREE.BufferGeometry().setFromPoints(
            Array.from({ length: 450 }, () => new THREE.Vector3(
                (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 4 - 1
            ))
        );
        const dustInk = new THREE.PointsMaterial({
            color: dark ? 0x68b7a4 : 0x1f6b5e, size: 0.035, transparent: true, opacity: 0.6
        });
        const dust = new THREE.Points(dustGeometry, dustInk);
        scene.add(dust);

        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const tilt = { x: 0, y: 0 };
        const move = (e) => {
            const box = el.getBoundingClientRect();
            tilt.x = (e.clientY - box.top) / box.height - 0.5;
            tilt.y = (e.clientX - box.left) / box.width - 0.5;
        };
        const draw = (ms = 0) => {
            world.rotation.y += (ms * 0.00012 + tilt.y * 1.6 - world.rotation.y) * 0.04;
            world.rotation.x += (tilt.x * 0.9 - world.rotation.x) * 0.04;
            rings.forEach((ring, i) => { ring.rotation.y = ms * (i ? -0.00018 : 0.00025); });
            dust.rotation.z = ms * 0.000015;
            renderer.render(scene, camera);
        };
        const sizer = new ResizeObserver(() => {
            renderer.setSize(el.clientWidth, el.clientHeight);
            camera.aspect = el.clientWidth / el.clientHeight;
            camera.updateProjectionMatrix();
            if (still) draw();
        });
        sizer.observe(el);
        el.addEventListener("pointermove", move);
        if (!still) renderer.setAnimationLoop(draw);

        return () => {
            renderer.setAnimationLoop(null);
            sizer.disconnect();
            el.removeEventListener("pointermove", move);
            [dotGeometry, lineGeometry, dots, lines, ringGeometry, ringInk, dustGeometry, dustInk].forEach((item) => item.dispose());
            renderer.dispose();
            renderer.domElement.remove();
        };
    }, [dark]);

    return <div ref={mount} className="wl-scene" aria-hidden="true" />;
}

export default BookingScene;