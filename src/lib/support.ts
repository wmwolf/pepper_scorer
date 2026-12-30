// The "buy me a piece of pizza" button at the end of a game, for the scorer and practice mode.

export const pizzaHtml = (heading: string): string => `<h4 class="text-lg font-semibold text-gray-200 mb-4">${heading}</h4>
          <div class="flex justify-center">
            <a href="https://buymeacoffee.com/billwolf" target="_blank" rel="noopener noreferrer"
            class="inline-flex items-center gap-2 px-8 py-4 bg-yellow-400 text-gray-950 font-bold rounded-lg hover:bg-yellow-300 transform hover:scale-105 transition-all shadow-lg">
              <span class="text-2xl">🍕</span>
              <span>Buy me a piece of pizza</span>
            </a>
          </div>`;
