// The winners' confetti, for the scorer and for practice.

/** Runs for 15 seconds, then clears up after itself. A modal dialog covers the page, so confetti for one goes inside it. */
export function createConfettiEffect(parent: HTMLElement = document.body): void {
    // Create a canvas for the confetti
    const canvas = document.createElement('canvas');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    canvas.style.position = 'fixed';
    canvas.style.top = '0';
    canvas.style.left = '0';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '1000';
    canvas.id = 'confetti-canvas';
    parent.appendChild(canvas);
    
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    
    const particles: Array<{
      x: number;
      y: number;
      size: number;
      color: string;
      speedX: number;
      speedY: number;
      rotation: number;
      rotationSpeed: number;
    }> = [];
    
    const colors = [
      '#f44336', '#e91e63', '#9c27b0', '#673ab7', 
      '#3f51b5', '#2196f3', '#03a9f4', '#00bcd4',
      '#009688', '#4caf50', '#8bc34a', '#cddc39', 
      '#ffeb3b', '#ffc107', '#ff9800', '#ff5722'
    ];
    
    // Constants for timing
    const ANIMATION_DURATION = 15000; // 15 seconds total
    const FADE_START = 14000;         // Start fading at 14 seconds
    const FADE_DURATION = 1000;       // 1 second fade duration
    
    // Create particles
    for (let i = 0; i < 180; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height - canvas.height,
        size: Math.random() * 10 + 5,
        color: colors[Math.floor(Math.random() * colors.length)] || '#ff0000',
        speedX: Math.random() * 6 - 3,
        speedY: Math.random() * 3 + 2,
        rotation: Math.random() * 360,
        rotationSpeed: Math.random() * 10 - 5
      });
    }
    
    const startTime = Date.now();
    let canvasOpacity = 1;
    
    // Animation loop
    function animate() {
      const now = Date.now();
      const elapsed = now - startTime;
      
      // Check if animation is complete
      if (elapsed > ANIMATION_DURATION || !canvas.isConnected) {
        canvas.remove();
        return;
      }
      
      // Calculate canvas opacity for fade-out
      if (elapsed > FADE_START) {
        canvasOpacity = 1 - (elapsed - FADE_START) / FADE_DURATION;
        if (canvasOpacity < 0) canvasOpacity = 0;
      }
      
      // Clear canvas
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        
        // Set global canvas opacity
        ctx.globalAlpha = canvasOpacity;
      }
      
      // Draw and update particles
      particles.forEach(particle => {
        // Draw particle
        if (ctx) {
          ctx.save();
          ctx.translate(particle.x, particle.y);
          ctx.rotate((particle.rotation * Math.PI) / 180);
          ctx.fillStyle = particle.color;
          ctx.fillRect(-particle.size / 2, -particle.size / 2, particle.size, particle.size);
          ctx.restore();
        }
        
        // Update position
        particle.x += particle.speedX;
        particle.y += particle.speedY;
        particle.rotation += particle.rotationSpeed;
        
        // Reset particle if it's off screen
        if (particle.y > canvas.height) {
          // Gradually reduce recycling probability over time
          // This creates a natural thinning effect
          const timeRatio = Math.min(1, elapsed / FADE_START);
          const recycleChance = 0.9 - (0.7 * timeRatio);
          
          if (Math.random() < recycleChance) {
            particle.y = -particle.size;
            particle.x = Math.random() * canvas.width;
          }
        }
      });
      
      // Continue animation
      requestAnimationFrame(animate);
    }
    
    // Start animation
    animate();
  }
