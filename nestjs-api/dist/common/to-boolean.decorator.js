"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ToBoolean = ToBoolean;
const class_transformer_1 = require("class-transformer");
const TRUE_LITERALS = new Set(['true', '1']);
const FALSE_LITERALS = new Set(['false', '0']);
function ToBoolean() {
    return (0, class_transformer_1.Transform)(({ value }) => {
        if (typeof value === 'boolean')
            return value;
        if (typeof value === 'number')
            return value === 1 ? true : value === 0 ? false : value;
        if (typeof value === 'string') {
            const v = value.trim().toLowerCase();
            if (TRUE_LITERALS.has(v))
                return true;
            if (FALSE_LITERALS.has(v))
                return false;
        }
        return value;
    });
}
//# sourceMappingURL=to-boolean.decorator.js.map