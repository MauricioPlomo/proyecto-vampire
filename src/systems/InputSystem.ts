import Phaser from 'phaser';
import { GAME_EVENTS, REGISTRY_KEYS } from '../core/constants';
import { combineMovementInputs, normalizeVector } from '../core/math';
import type { Vec2, VirtualJoystickState } from '../core/types';

interface MovementKeys {
  w: Phaser.Input.Keyboard.Key;
  a: Phaser.Input.Keyboard.Key;
  s: Phaser.Input.Keyboard.Key;
  d: Phaser.Input.Keyboard.Key;
  up: Phaser.Input.Keyboard.Key;
  left: Phaser.Input.Keyboard.Key;
  down: Phaser.Input.Keyboard.Key;
  right: Phaser.Input.Keyboard.Key;
}

/**
 * Reads WASD and Arrow keyboard input (capturing arrows to block page scroll),
 * combines it with the dynamic virtual joystick vector, and resets stuck
 * inputs on window blur / tab visibility changes.
 */
export class InputSystem {
  private readonly scene: Phaser.Scene;
  private keys: MovementKeys | null = null;

  private readonly onWindowBlur = (): void => {
    this.resetInputs();
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.resetInputs();
    }
  };

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    const keyboard = scene.input.keyboard;
    if (keyboard) {
      const { KeyCodes } = Phaser.Input.Keyboard;
      this.keys = {
        w: keyboard.addKey(KeyCodes.W, true),
        a: keyboard.addKey(KeyCodes.A, true),
        s: keyboard.addKey(KeyCodes.S, true),
        d: keyboard.addKey(KeyCodes.D, true),
        up: keyboard.addKey(KeyCodes.UP, true),
        left: keyboard.addKey(KeyCodes.LEFT, true),
        down: keyboard.addKey(KeyCodes.DOWN, true),
        right: keyboard.addKey(KeyCodes.RIGHT, true),
      };
    }

    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('visibilitychange', this.onVisibilityChange);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  /** Returns the combined normalized/clamped movement direction in [-1, 1]. */
  public getMovementVector(): Vec2 {
    const keyboardVec = this.readKeyboardVector();
    const joystickState = this.scene.registry.get(REGISTRY_KEYS.VIRTUAL_JOYSTICK) as
      | VirtualJoystickState
      | undefined;

    if (!joystickState || !joystickState.active) {
      return keyboardVec;
    }

    return combineMovementInputs(keyboardVec, joystickState);
  }

  /** Clears all held keys, active pointers, and virtual joystick state. */
  public resetInputs(): void {
    this.scene.input.keyboard?.resetKeys();

    const pointers = this.scene.input.manager?.pointers;
    if (pointers) {
      for (let i = 0; i < pointers.length; i += 1) {
        pointers[i].reset();
      }
    }

    const joystickState = this.scene.registry.get(REGISTRY_KEYS.VIRTUAL_JOYSTICK) as
      | VirtualJoystickState
      | undefined;
    if (joystickState) {
      joystickState.active = false;
      joystickState.x = 0;
      joystickState.y = 0;
    }

    this.scene.game.events.emit(GAME_EVENTS.RESET_INPUTS);
  }

  /** Releases keyboard key bindings and DOM listeners to avoid leaks on restart. */
  public destroy(): void {
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('visibilitychange', this.onVisibilityChange);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);

    const keyboard = this.scene.input.keyboard;
    if (keyboard && this.keys) {
      for (const key of Object.values(this.keys)) {
        keyboard.removeKey(key, true, true);
      }
    }
    this.keys = null;
  }

  private readKeyboardVector(): Vec2 {
    if (!this.keys) {
      return { x: 0, y: 0 };
    }
    const right = this.keys.d.isDown || this.keys.right.isDown;
    const left = this.keys.a.isDown || this.keys.left.isDown;
    const down = this.keys.s.isDown || this.keys.down.isDown;
    const up = this.keys.w.isDown || this.keys.up.isDown;

    const x = (right ? 1 : 0) - (left ? 1 : 0);
    const y = (down ? 1 : 0) - (up ? 1 : 0);
    return normalizeVector(x, y);
  }
}
