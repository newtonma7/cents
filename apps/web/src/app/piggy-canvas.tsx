"use client";

import { useEffect, useRef } from "react";

const PIGGY_ART = [
    "         ==.,,::==                                                        ",
    "        :=--;::;;++;=                                                     ",
    "       =-***-=+;;+++++=             .===========.                         ",
    "       =**##*-==+;+==+++=   ==.,,,,,,,,,;;;;;;;+-=:::==                   ",
    "       =-*##*--=+;;====++;:::,,,,,,,,,@@@@@@@@@@@;:;;;;;:=                ",
    "        =*****-==+;+====+++++;;:::::::*@@=,:::;;;;;;;;;;;;;;=             ",
    "        ,------=+;;;+==-====+;;:::::::+*::::::;;;;;;;;;;;;;;;+=           ",
    "         ;==;:,,,,.,:+----=++;;;::::::::::::;;;;;;;;;++++++++;;+=         ",
    "         =:..........,:;;;;;;;;;;::::,,,::;;;;;+++++++++++++++++++=       ",
    "         =.........,,,,,::;;;;;:;-%@@%#*+;;;++;;+++++++++++++++++;;;      ",
    "        ...........,,,,,::;;;:,+%@@@@@%%#*=+++++;++==========++++++;;     ",
    "      =............,,,,,::;;;;;+-#@@@@@@%#*=++++;;+============+++++++    ",
    "     =..............,,,,::;;;+++=-*#%@@@%#*==+;++;+============+++++++;   ",
    "    =...  -........,,,,:::;;;++==--##%@@%#*-==+++;+============++++++++;  ",
    "   =...   .........,,,::::;;+++==--*#%%@@%*====++;+==============+++++;;= ",
    "  =.....,.......,,,,,:::;;;;++====-**#@@@@#-++=++;+==============+++++++; ",
    "  .......,,,,,,,,,,::::;;;++++=====-*#%@@@@*+;+++;+==============++++++++=",
    " =...,,,,,,,:::::::;;;;;;;+++++====--**#%@@@=+=+++==========+++==++++++++:",
    " ...,,,,,:::;;;;;;;++++++++   ========--*#@@#==+==========+++++++++++++++;",
    "=....,,,,:::;;+++++====+++     ===========-#@*-=======++++++++++++++++++;+",
    "=.......,,,:;;+++=========     -----=========-====++++++++++++++++++++++;+",
    ".,.....,,,,::;;++========--- ---------======+++++++++++++++++++==+++++++;;",
    ".,,:;::,,,,:::;;++==----------******------====+++++++++++++++====+++++++;:",
    "=;=======+::;;;;+==------************-----=====++++++++++========+++++++;=",
    "=+---===---=+;;++==-******************----=======================++++++;+ ",
    "==--@%-------=======-##***#########****----======================+++++;;; ",
    "==--@@*==--------====-%#############****----=====================+++++;+= ",
    " ;====+===--#---*-====#@%%%%%%%%%###*****---====================+++++++=  ",
    " =========-%@%=-**-==-#@@%%%%%%%%%###*****----=================+++++++=   ",
    "  =========-@*+--*----%@@@@@@@%%%%%###****------===============++++++=    ",
    "    =======-=+=--#*--*%@@@@@@@@%%%%###****---------============+++++=     ",
    "     =+======---*****#@@@@@@@@@@%%#####***---------=============++++=     ",
    "       :+===--******#@@@@@@@@@@%%%%###****---------==================     ",
    "       ,;+==-**###%%@@@@@@@@@@@%%%####******--------===========---==;     ",
    "       :;====-**##%@@@@@@@@@@@@%%%####******---------=======-##**--==     ",
    "       :+=*##*--**##%%%@@@@@@@@%%%%###******----------==-=%@@%#***==      ",
    "        ;-*#@@@@#=-*##%%%%%%%%%%%%%###********--------==  %%@#-===        ",
    "          =*-%###*==-**###%%%%%%%#####*********--*=-=                     ",
    "                       ==-*#############*******==                         ",
    "                            =**##%%%%######***-                           ",
    "                             *#@@@@@@%%##**--==                           ",
    "                             =*%@@@@@@%#***--=+                           ",
    "                             =-#%@@@@@%#***--==                           ",
    "                              =-%@@@@%%#***--=                            ",
    "                                 =##%%%#*--=                              ",
];

const EYE_SPECS = [
    { gx: 8.1, gy: 14.0, rx: 0.95, ry: 1.15, tilt: 0.25 },
    { gx: 28.0, gy: 19.7, rx: 1.55, ry: 1.3, tilt: -0.15 },
];

type Particle = {
    homeX: number;
    homeY: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    mass: number;
    char: string;
    eye?: { rx: number; ry: number; tilt: number };
};

type Coin = {
    x: number;
    y: number;
    vx: number;
    vy: number;
    spin: number;
    spinSpeed: number;
};

type Spark = {
    x: number;
    y: number;
    vx: number;
    vy: number;
    life: number;
    char: string;
};

const SPRING = 0.045;
const DAMPING = 0.86;
const REPEL_RADIUS = 72;
const REPEL_STRENGTH = 2.6;
const SLOT_GX = 43;
const SLOT_GY = 4.2;
const SPARK_CHARS = ["*", "+", ".", "'"];

export default function PiggyCanvas() {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) {
            return;
        }
        const ctx = canvas.getContext("2d");
        if (!ctx) {
            return;
        }

        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const rows = PIGGY_ART.length;
        const cols = Math.max(...PIGGY_ART.map((line) => line.length));
        const pointer = { x: -9999, y: -9999, active: false };
        const coins: Coin[] = [];
        const sparks: Spark[] = [];
        let particles: Particle[] = [];
        let width = 0;
        let height = 0;
        let fontSize = 9;
        let fontFamily = getComputedStyle(canvas).fontFamily || "ui-monospace, monospace";
        let slotX = 0;
        let slotY = 0;
        let stepX = 6;
        let stepY = 10;
        let rafId = 0;

        function buildParticles() {
            const rect = canvas!.getBoundingClientRect();
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            width = Math.max(280, Math.round(rect.width));
            height = Math.max(260, Math.round(rect.height));
            canvas!.width = Math.round(width * dpr);
            canvas!.height = Math.round(height * dpr);
            ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);

            const padX = 8;
            const padTop = 36;
            const padBottom = 6;
            const cellW = (width - padX * 2) / cols;
            const cellH = (height - padTop - padBottom) / rows;
            stepX = Math.min(cellW, cellH * 0.56);
            stepY = stepX / 0.56;
            fontSize = Math.max(8, Math.round(stepY * 1.08));

            const startX = (width - cols * stepX) / 2 + stepX / 2;
            const startY = padTop + (height - padTop - padBottom - rows * stepY) / 2 + stepY / 2;
            slotX = startX + SLOT_GX * stepX;
            slotY = startY + SLOT_GY * stepY;
            const next: Particle[] = [];

            for (let r = 0; r < rows; r++) {
                const line = PIGGY_ART[r];
                for (let c = 0; c < line.length; c++) {
                    const ch = line[c];
                    if (ch === " ") {
                        continue;
                    }
                    const hx = startX + c * stepX;
                    const hy = startY + r * stepY;
                    // Deterministic per-cell mass breaks up rigid ring edges during repulsion.
                    const mass = 0.72 + ((r * 31 + c * 17) % 13) / 20;
                    next.push({
                        homeX: hx,
                        homeY: hy,
                        x: hx,
                        y: hy,
                        vx: 0,
                        vy: 0,
                        mass,
                        char: ch,
                    });
                }
            }

            for (const eye of EYE_SPECS) {
                const hx = startX + eye.gx * stepX;
                const hy = startY + eye.gy * stepY;
                next.push({
                    homeX: hx,
                    homeY: hy,
                    x: hx,
                    y: hy,
                    vx: 0,
                    vy: 0,
                    mass: 0.9,
                    char: "",
                    eye: {
                        rx: eye.rx * stepX,
                        ry: eye.ry * stepY,
                        tilt: eye.tilt,
                    },
                });
            }

            particles = next;
        }

        buildParticles();
        document.fonts?.ready.then(() => {
            fontFamily = getComputedStyle(canvas).fontFamily || fontFamily;
        });

        const onMove = (event: PointerEvent) => {
            const rect = canvas.getBoundingClientRect();
            const px = event.clientX - rect.left;
            const py = event.clientY - rect.top;
            const margin = REPEL_RADIUS;
            const near = px >= -margin && px <= rect.width + margin
                && py >= -margin && py <= rect.height + margin;
            pointer.active = near;
            if (near) {
                pointer.x = px;
                pointer.y = py;
            }
        };

        const onLeave = () => {
            pointer.active = false;
        };

        const onUp = (event: PointerEvent) => {
            if (event.pointerType !== "mouse") {
                pointer.active = false;
            }
        };

        const onClick = (event: MouseEvent) => {
            if (reducedMotion) {
                return;
            }
            const rect = canvas.getBoundingClientRect();
            const px = event.clientX - rect.left;
            const py = event.clientY - rect.top;
            const hit = particles.some(
                (p) => Math.hypot(p.homeX - px, p.homeY - py) < 28,
            );
            if (!hit) {
                return;
            }
            const jitter = (Math.random() - 0.5) * stepX * 3.5;
            coins.push({
                x: slotX + jitter,
                y: Math.max(-18, slotY - stepY * 7.5),
                vx: -jitter * 0.045,
                vy: -1.4 - Math.random() * 0.8,
                spin: Math.random() * Math.PI,
                spinSpeed: (Math.random() > 0.5 ? 1 : -1) * (0.22 + Math.random() * 0.14),
            });
        };

        const observer = new ResizeObserver(() => buildParticles());
        observer.observe(canvas);
        canvas.addEventListener("click", onClick);
        window.addEventListener("pointermove", onMove, { passive: true });
        window.addEventListener("pointerdown", onMove, { passive: true });
        window.addEventListener("pointerup", onUp, { passive: true });
        window.addEventListener("pointercancel", onUp, { passive: true });
        document.addEventListener("mouseleave", onLeave);

        const repelR2 = REPEL_RADIUS * REPEL_RADIUS;

        function draw() {
            ctx!.clearRect(0, 0, width, height);
            ctx!.font = `700 ${fontSize}px ${fontFamily}`;
            ctx!.textAlign = "center";
            ctx!.textBaseline = "middle";

            for (let i = 0; i < particles.length; i++) {
                const p = particles[i];

                if (!reducedMotion) {
                    p.vx += (p.homeX - p.x) * SPRING;
                    p.vy += (p.homeY - p.y) * SPRING;
                    if (pointer.active) {
                        const dx = p.x - pointer.x;
                        const dy = p.y - pointer.y;
                        const d2 = dx * dx + dy * dy;
                        if (d2 < repelR2 && d2 > 0.0001) {
                            const dist = Math.sqrt(d2);
                            const falloff = 1 - dist / REPEL_RADIUS;
                            const force = falloff * falloff * REPEL_STRENGTH * p.mass;
                            p.vx += (dx / dist) * force;
                            p.vy += (dy / dist) * force;
                        }
                    }
                    p.vx *= DAMPING;
                    p.vy *= DAMPING;
                    p.x += p.vx;
                    p.y += p.vy;
                } else {
                    p.x = p.homeX;
                    p.y = p.homeY;
                }

                if (p.eye) {
                    ctx!.fillStyle = "#0a0a0a";
                    ctx!.beginPath();
                    ctx!.ellipse(p.x, p.y, p.eye.rx, p.eye.ry, p.eye.tilt, 0, Math.PI * 2);
                    ctx!.fill();
                } else {
                    ctx!.fillStyle = "#121012";
                    ctx!.fillText(p.char, p.x, p.y);
                }
            }

            if (coins.length > 0) {
                ctx!.save();
                ctx!.beginPath();
                ctx!.rect(0, 0, width, slotY + stepY * 0.45);
                ctx!.clip();

                const coinFont = Math.max(10, Math.round(fontSize * 1.22));
                ctx!.font = `700 ${coinFont}px ${fontFamily}`;

                for (let i = coins.length - 1; i >= 0; i--) {
                    const c = coins[i];
                    c.vy += 0.44;
                    c.x += c.vx;
                    c.y += c.vy;
                    c.spin += c.spinSpeed;

                    const edge = Math.abs(Math.cos(c.spin));
                    const rim = edge < 0.35 ? "(|)" : edge < 0.65 ? "($)" : "($)";
                    ctx!.fillStyle = "#121012";
                    if (edge >= 0.35) {
                        ctx!.fillText(".-.", c.x, c.y - coinFont * 0.85);
                        ctx!.fillText("'-'", c.x, c.y + coinFont * 0.85);
                    }
                    ctx!.fillText(rim[0], c.x - coinFont * 0.62, c.y);
                    ctx!.fillText(rim[2], c.x + coinFont * 0.62, c.y);
                    ctx!.fillStyle = "#ec4899";
                    ctx!.fillText(rim[1], c.x, c.y);

                    if (c.y - coinFont > slotY) {
                        coins.splice(i, 1);
                        for (let j = 0; j < particles.length; j++) {
                            const p = particles[j];
                            const dist = Math.hypot(p.homeX - slotX, p.homeY - slotY);
                            const falloff = Math.max(0.15, 1 - dist / (width * 0.7));
                            p.vy += 1.65 * falloff;
                        }
                        for (let s = 0; s < 5; s++) {
                            const angle = -Math.PI * (0.2 + (s / 4) * 0.6);
                            const speed = 1.6 + Math.random() * 1.8;
                            sparks.push({
                                x: slotX + (Math.random() - 0.5) * stepX * 4,
                                y: slotY,
                                vx: Math.cos(angle) * speed,
                                vy: Math.sin(angle) * speed - 0.6,
                                life: 1,
                                char: SPARK_CHARS[s % SPARK_CHARS.length],
                            });
                        }
                    }
                }
                ctx!.restore();
            }

            if (sparks.length > 0) {
                const sparkFont = Math.max(10, Math.round(fontSize * 1.25));
                ctx!.font = `700 ${sparkFont}px ${fontFamily}`;
                for (let i = sparks.length - 1; i >= 0; i--) {
                    const s = sparks[i];
                    s.vy += 0.08;
                    s.x += s.vx;
                    s.y += s.vy;
                    s.life -= 0.045;
                    if (s.life <= 0) {
                        sparks.splice(i, 1);
                        continue;
                    }
                    ctx!.fillStyle = `rgba(236, 72, 153, ${s.life.toFixed(2)})`;
                    ctx!.fillText(s.char, s.x, s.y);
                }
            }

            rafId = requestAnimationFrame(draw);
        }

        rafId = requestAnimationFrame(draw);

        return () => {
            cancelAnimationFrame(rafId);
            observer.disconnect();
            canvas.removeEventListener("click", onClick);
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerdown", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            document.removeEventListener("mouseleave", onLeave);
        };
    }, []);

    return (
        <div className="piggy-stage">
            <canvas
                ref={canvasRef}
                className="piggy-canvas"
                role="img"
                aria-label="Interactive ASCII art piggy bank"
            />
        </div>
    );
}
