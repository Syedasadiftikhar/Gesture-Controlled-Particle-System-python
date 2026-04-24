import * as THREE from 'three';
import { HandLandmarker, FilesetResolver, DrawingUtils } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8";

// --- DOM Elements ---
const video = document.getElementById("webcam");
const canvasElement = document.getElementById("output_canvas");
const canvasCtx = canvasElement.getContext("2d");
const loadingOverlay = document.getElementById("loading-overlay");
const container = document.getElementById("scene-container");
const handStatusEl = document.getElementById("hand-status");
const gestureStatusEl = document.getElementById("gesture-status");
const shapeStatusEl = document.getElementById("shape-status");

// --- MediaPipe Variables ---
let handLandmarker;
let webcamRunning = false;
let lastVideoTime = -1;
let gestureResults = undefined;

// --- Three.js Variables ---
let scene, camera, renderer;
let particleGeometry, particleMaterial, particles;
let virtualContainer; 
const numParticles = 15000; // Increased for better visual density

// Precalculated shapes
const shapes = {
    SPHERE: new Float32Array(numParticles * 3),
    TORUS: new Float32Array(numParticles * 3),
    GRID: new Float32Array(numParticles * 3),
    HELIX: new Float32Array(numParticles * 3),
    GALAXY: new Float32Array(numParticles * 3)
};
let currentShape = 'TORUS';

const easeRate = 0.05; // Slightly slower for smoother transitions

// Colors
const colorClose = new THREE.Color(0x00ffff);
const colorMid = new THREE.Color(0xaa00ff);
const colorFar = new THREE.Color(0xff0088);
const tempColor = new THREE.Color();

// Start Initialization
initThreeJS();
generateShapes();
initMediaPipe();

function initThreeJS() {
    scene = new THREE.Scene();
    scene.background = null; 
    
    // camera
    camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.z = 40; 
    
    // renderer
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(renderer.domElement);
    
    // virtual group to act as hand's transform
    virtualContainer = new THREE.Group();
    scene.add(virtualContainer); 
    
    // Particles setup
    particleGeometry = new THREE.BufferGeometry();
    const positions = new Float32Array(numParticles * 3);
    const colors = new Float32Array(numParticles * 3);
    const sizes = new Float32Array(numParticles);
    
    // Initialize with a random cloud
    for(let i=0; i<numParticles; i++) {
        positions[i*3] = (Math.random() - 0.5) * 60;
        positions[i*3+1] = (Math.random() - 0.5) * 60;
        positions[i*3+2] = (Math.random() - 0.5) * 60;
        colors[i*3] = 1;
        colors[i*3+1] = 1;
        colors[i*3+2] = 1;
        sizes[i] = Math.random() * 0.5 + 0.1;
    }
    
    particleGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    particleGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    particleGeometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1)); // We can use shader material for size variation if we want, but PointsMaterial uses global size. Let's keep it simple.
    
    const sprite = createParticleTexture();
    
    particleMaterial = new THREE.PointsMaterial({
        size: 0.35,
        vertexColors: true,
        blending: THREE.AdditiveBlending,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        map: sprite
    });
    
    particles = new THREE.Points(particleGeometry, particleMaterial);
    scene.add(particles);
    
    // resize listener
    window.addEventListener('resize', onWindowResize);
    
    // animation loop
    renderer.setAnimationLoop(animate);
}

function createParticleTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.1, 'rgba(255,255,255,0.8)');
    gradient.addColorStop(0.4, 'rgba(0,255,255,0.2)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(canvas);
}

function generateShapes() {
    const indices = Array.from({length: numParticles}, (_, i) => i);
    // Shuffle
    for (let i = indices.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    
    for(let i=0; i<numParticles; i++) {
        const idx = indices[i];
        
        // 1. SPHERE
        const phi = Math.acos( -1 + ( 2 * i ) / numParticles );
        const theta = Math.sqrt( numParticles * Math.PI ) * phi;
        const radius = 8;
        shapes.SPHERE[idx*3] = radius * Math.cos(theta) * Math.sin(phi);
        shapes.SPHERE[idx*3+1] = radius * Math.sin(theta) * Math.sin(phi);
        shapes.SPHERE[idx*3+2] = radius * Math.cos(phi);
        
        // 2. TORUS
        const u = Math.random() * Math.PI * 2;
        const v = Math.random() * Math.PI * 2;
        const R = 10;
        const r = 3;
        shapes.TORUS[idx*3] = (R + r * Math.cos(v)) * Math.cos(u);
        shapes.TORUS[idx*3+1] = (R + r * Math.cos(v)) * Math.sin(u);
        shapes.TORUS[idx*3+2] = r * Math.sin(v);
        
        // 3. GRID / CUBE
        shapes.GRID[idx*3] = (Math.random() - 0.5) * 20;
        shapes.GRID[idx*3+1] = (Math.random() - 0.5) * 20;
        shapes.GRID[idx*3+2] = (Math.random() - 0.5) * 20;
        
        // 4. HELIX (Double DNA-like structure)
        const t = (i / numParticles) * Math.PI * 10; // 5 full turns
        const helixRadius = 5;
        const offset = (i % 2 === 0) ? 0 : Math.PI; // Two strands
        // add some random thickness
        const hr = helixRadius + (Math.random() - 0.5) * 1.5;
        shapes.HELIX[idx*3] = hr * Math.cos(t + offset);
        shapes.HELIX[idx*3+1] = (i / numParticles - 0.5) * 30; // height
        shapes.HELIX[idx*3+2] = hr * Math.sin(t + offset);

        // 5. GALAXY (Spiral)
        const spiralArms = 3;
        const armIndex = i % spiralArms;
        const angleOffset = (Math.PI * 2 / spiralArms) * armIndex;
        // Distribute mostly towards center
        const galaxyRadius = 15;
        const sq = Math.pow(Math.random(), 2); 
        const rGalaxy = sq * galaxyRadius; 
        const a = rGalaxy * 0.8; // spiral tightness
        const randTheta = (Math.random() - 0.5) * 1.5; // thickness of arm
        const thetaGalaxy = a + angleOffset + randTheta;
        
        shapes.GALAXY[idx*3] = rGalaxy * Math.cos(thetaGalaxy);
        shapes.GALAXY[idx*3+1] = (Math.random() - 0.5) * (galaxyRadius - rGalaxy) * 0.3; // flatter at edges, thicker at center
        shapes.GALAXY[idx*3+2] = rGalaxy * Math.sin(thetaGalaxy);
    }
}

async function initMediaPipe() {
    try {
        const vision = await FilesetResolver.forVisionTasks(
            "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8/wasm"
        );
        handLandmarker = await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`,
                delegate: "GPU"
            },
            runningMode: "VIDEO",
            numHands: 2 // Allow tracking up to 2 hands!
        });
        
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
            const stream = await navigator.mediaDevices.getUserMedia({ video: true });
            video.srcObject = stream;
            video.addEventListener("loadeddata", () => {
                webcamRunning = true;
                loadingOverlay.classList.add('hidden');
                
                // Align canvas resolution with video inner resolution
                canvasElement.width = video.videoWidth;
                canvasElement.height = video.videoHeight;
                
                // Show HUD
                handStatusEl.style.display = 'block';
                gestureStatusEl.style.display = 'block';
                shapeStatusEl.style.display = 'block';
            });
        }
    } catch (err) {
        console.error("Webcam or AI error:", err);
        document.getElementById('loading-text').innerText = "Initialization Failed";
        document.querySelector('#loading-overlay p').innerText = "Camera access denied. Please allow camera or use localhost.";
    }
}

function getDist(p1, p2) {
    return Math.sqrt((p1.x - p2.x)**2 + (p1.y - p2.y)**2 + (p1.z - p2.z)**2);
}

function isFist(landmarks) {
    const wrist = landmarks[0];
    let isClosed = true;
    const tips = [8, 12, 16, 20];
    const mcps = [5, 9, 13, 17];
    
    for (let i = 0; i < 4; i++) {
        const tipDist = getDist(landmarks[tips[i]], wrist);
        const mcpDist = getDist(landmarks[mcps[i]], wrist);
        if (tipDist > mcpDist) {
            isClosed = false;
            break;
        }
    }
    return isClosed;
}

// target transforms
let targetContainerScale = 1.0;
let targetPosition = new THREE.Vector3(0, 0, 0);
let targetRotationX = 0;
let targetRotationY = 0;
let targetRotationZ = 0;

// To add momentum to rotation
let autoSpinY = 0.002;
let autoSpinX = 0.001;

function updateHUDStatus(handsDetected, gestureDesc, shapeName) {
    if (handsDetected === 0) {
        handStatusEl.innerText = "Searching for hands...";
        handStatusEl.style.borderColor = "var(--warn-color)";
    } else if (handsDetected === 1) {
        handStatusEl.innerText = "1 Hand Detected";
        handStatusEl.style.borderColor = "var(--accent-color)";
    } else {
        handStatusEl.innerText = "2 Hands Detected!";
        handStatusEl.style.borderColor = "var(--highlight-color)";
    }
    
    gestureStatusEl.innerText = `Gesture: ${gestureDesc}`;
    shapeStatusEl.innerText = `Morphing: ${shapeName}`;
}

function mapTo3DSpace(lm) {
    // MediaPipe: x [0=left..1=right], y [0=top..1=bottom], z [negative is closer to camera]
    // ThreeJS: x [pos is right], y [pos is up], z [pos is towards camera]
    // Because we mirrored the webcam via CSS, hand movements are visually reversed on camera but natively correct in MediaPipe array compared to real world.
    // Wait, let's map it smoothly. 
    return {
        x: (0.5 - lm.x) * 60,
        y: -(lm.y - 0.5) * 45,
        z: -lm.z * 50
    };
}

function animate() {
    if (webcamRunning && video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime;
        
        // Dynamically correct canvas resolution if it was missing during load
        if (canvasElement.width !== video.videoWidth && video.videoWidth > 0) {
            canvasElement.width = video.videoWidth;
            canvasElement.height = video.videoHeight;
        }
        
        gestureResults = handLandmarker.detectForVideo(video, performance.now());
    }
    
    // Clear canvas logic every frame
    canvasCtx.save();
    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);
    
    let activeGesture = "None";
    
    if (gestureResults && gestureResults.landmarks && gestureResults.landmarks.length > 0) {
        const hands = gestureResults.landmarks;
        const numHands = hands.length;
        
        // Beautifully draw the MediaPipe Skeleton
        const drawingUtils = new DrawingUtils(canvasCtx);
        for (const landmarks of hands) {
            drawingUtils.drawConnectors(landmarks, HandLandmarker.HAND_CONNECTIONS, {
                color: "#00ffcc",
                lineWidth: 4
            });
            drawingUtils.drawLandmarks(landmarks, { 
                color: "#ff00cc", 
                lineWidth: 2, 
                radius: 3 
            });
        }
        
        if (numHands === 1) {
            // --- ONE HAND INTERACTION ---
            const hand = hands[0];
            const fist = isFist(hand);
            
            // 1. Zoom via Pinch
            const pinchDist = getDist(hand[4], hand[8]); // thumb & index
            targetContainerScale = THREE.MathUtils.clamp((pinchDist * 10), 0.3, 3.5);
            
            // 2. Position via Index Tip
            const p3d = mapTo3DSpace(hand[8]);
            targetPosition.set(p3d.x, p3d.y, p3d.z);
            
            // 3. Rotation via Hand Angle (Wrist to Middle Finger MCP)
            const dx = hand[9].x - hand[0].x;
            const dy = hand[9].y - hand[0].y;
            targetRotationX = Math.atan2(-dy, dx);
            targetRotationY = Math.atan2(hand[9].z * 10, dx); // use z for 3D depth tilt

            if (fist) {
                currentShape = 'SPHERE';
                activeGesture = "Fist (Closed)";
                // Give it a fast spin naturally
                autoSpinY = 0.05;
                autoSpinX = 0.02;
            } else {
                currentShape = 'TORUS';
                activeGesture = "Open Hand";
                autoSpinY = 0.01;
                autoSpinX = 0;
            }
            
            updateHUDStatus(1, activeGesture + ` (Pinch: ${Math.round(pinchDist*100)})`, currentShape);
            
        } else if (numHands === 2) {
            // --- TWO HANDS INTERACTION ---
            const hand1 = hands[0];
            const hand2 = hands[1];
            
            const fist1 = isFist(hand1);
            const fist2 = isFist(hand2);
            
            // 1. Zoom via Distance between two index fingers
            const distBetweenHands = getDist(hand1[8], hand2[8]);
            targetContainerScale = THREE.MathUtils.clamp((distBetweenHands * 3.5), 0.5, 4.0);
            
            // 2. Position via average of the two index fingers
            const p1 = mapTo3DSpace(hand1[8]);
            const p2 = mapTo3DSpace(hand2[8]);
            targetPosition.set((p1.x + p2.x)/2, (p1.y + p2.y)/2, (p1.z + p2.z)/2);
            
            // 3. Rotation based on the angle between the two hands!
            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const dz = p2.z - p1.z;
            targetRotationZ = Math.atan2(dy, dx); // Tilt left/right like turning a steering wheel!
            targetRotationY = Math.atan2(dz, dx);
            
            if (fist1 && fist2) {
                // Two Fists (Creates a tight Grid/Cube)
                currentShape = 'GRID';
                activeGesture = "Double Fist (Compact)";
            } else if (!fist1 && !fist2) {
                // Two Open Hands (Galaxy Splat!)
                currentShape = 'GALAXY';
                activeGesture = "Double Open (Nebula Spread)";
                autoSpinY = 0.02; // Majestic spin
            } else {
                // One Open, One Fist (DNA Helix)
                currentShape = 'HELIX';
                activeGesture = "Mixed Pulse (Helix DNA)";
                autoSpinY = 0.08; // Fast spin for DNA effect
            }
            
            updateHUDStatus(2, activeGesture, currentShape);
        }
        
    } else {
        // Fallback states if hand is lost
        targetPosition.set(0, 0, 0);
        targetRotationX = 0;
        targetRotationZ = 0;
        autoSpinY = 0.005; 
        autoSpinX = 0.002;
        targetContainerScale = 1.0;
        // Float softly around torus or galaxy
        if (currentShape === 'SPHERE' || currentShape === 'GRID') {
             currentShape = 'GALAXY';
        }
        updateHUDStatus(0, "Wandering", currentShape);
    }
    
    canvasCtx.restore();
    
    // Smooth easing of virtual container
    virtualContainer.position.lerp(targetPosition, 0.1);
    virtualContainer.scale.lerp(new THREE.Vector3(targetContainerScale, targetContainerScale, targetContainerScale), 0.1);
    
    // Smooth rotation blending
    virtualContainer.rotation.x += (targetRotationX - virtualContainer.rotation.x) * 0.1 + autoSpinX;
    virtualContainer.rotation.y += (targetRotationY - virtualContainer.rotation.y) * 0.1 + autoSpinY;
    virtualContainer.rotation.z += (targetRotationZ - virtualContainer.rotation.z) * 0.1;
    
    virtualContainer.updateMatrixWorld();
    
    // Fast math for volumetric transformation
    const m = virtualContainer.matrixWorld.elements;
    const m00 = m[0], m01 = m[4], m02 = m[8], m03 = m[12];
    const m10 = m[1], m11 = m[5], m12 = m[9], m13 = m[13];
    const m20 = m[2], m21 = m[6], m22 = m[10], m23 = m[14];
    
    const positions = particleGeometry.attributes.position.array;
    const colors = particleGeometry.attributes.color.array;
    const targetShapePos = shapes[currentShape];
    const vcPos = virtualContainer.position;
    
    for(let i=0; i<numParticles; i++) {
        const idx = i*3;
        
        // Add a tiny bit of chaotic jitter per particle based on time for 'living' effect
        const jitterX = Math.sin(performance.now() * 0.001 + i) * 0.1;
        const jitterY = Math.cos(performance.now() * 0.0012 + i) * 0.1;
        const jitterZ = Math.sin(performance.now() * 0.0008 + i) * 0.1;

        const lx = targetShapePos[idx] + jitterX;
        const ly = targetShapePos[idx+1] + jitterY;
        const lz = targetShapePos[idx+2] + jitterZ;
        
        // Apply matrix transform
        const wx = m00 * lx + m01 * ly + m02 * lz + m03;
        const wy = m10 * lx + m11 * ly + m12 * lz + m13;
        const wz = m20 * lx + m21 * ly + m22 * lz + m23;
        
        // Ease particle to new position
        positions[idx] += (wx - positions[idx]) * easeRate;
        positions[idx+1] += (wy - positions[idx+1]) * easeRate;
        positions[idx+2] += (wz - positions[idx+2]) * easeRate;
        
        // Dynamic Coloring Engine
        const localDistSq = lx*lx + ly*ly + lz*lz;
        const dist = Math.sqrt(localDistSq);
        
        // Map distance [0, 20] to [0.0, 1.0]
        const alpha = Math.min(dist / 20.0, 1.0);
        
        if (alpha < 0.5) {
            tempColor.lerpColors(colorClose, colorMid, alpha * 2);
        } else {
            tempColor.lerpColors(colorMid, colorFar, (alpha - 0.5) * 2);
        }
        
        // Flash brightest in the center of the structure
        colors[idx] = tempColor.r;
        colors[idx+1] = tempColor.g;
        colors[idx+2] = tempColor.b;
    }
    
    particleGeometry.attributes.position.needsUpdate = true;
    particleGeometry.attributes.color.needsUpdate = true;
    
    renderer.render(scene, camera);
}

function onWindowResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}
