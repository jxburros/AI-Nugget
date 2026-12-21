"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.profileFor = exports.PROVIDER_PROFILES = void 0;
exports.adapterFor = adapterFor;
const errors_js_1 = require("../errors.js");
const anthropic_js_1 = require("./engines/anthropic.js");
const google_js_1 = require("./engines/google.js");
const ollama_js_1 = require("./engines/ollama.js");
const openaiChat_js_1 = require("./engines/openaiChat.js");
const responses_js_1 = require("./engines/responses.js");
const converse_js_1 = require("./engines/converse.js");
const profiles_js_1 = require("./profiles.js");
function adapterFor(provider, baseUrl, protocol) {
    const profile = (0, profiles_js_1.profileFor)(provider, baseUrl);
    if (protocol === 'converse')
        return new converse_js_1.ConverseAdapter(provider);
    if (protocol === 'responses' || (protocol === undefined && profile.defaultProtocol === 'responses'))
        return new responses_js_1.ResponsesAdapter(provider, profile);
    if (profile.engine === 'anthropic')
        return new anthropic_js_1.AnthropicAdapter(provider);
    if (profile.engine === 'google')
        return new google_js_1.GoogleAdapter(provider);
    if (profile.engine === 'ollama')
        return new ollama_js_1.OllamaAdapter(provider);
    if (profile.engine === 'responses')
        return new responses_js_1.ResponsesAdapter(provider, profile);
    if (profile.engine === 'converse')
        return new converse_js_1.ConverseAdapter(provider);
    if (profile.engine === 'openaiChat')
        return new openaiChat_js_1.OpenAIChatAdapter(provider, profile);
    throw new errors_js_1.AIError('Unknown provider engine', { kind: 'invalid_request', provider });
}
var profiles_js_2 = require("./profiles.js");
Object.defineProperty(exports, "PROVIDER_PROFILES", { enumerable: true, get: function () { return profiles_js_2.PROVIDER_PROFILES; } });
Object.defineProperty(exports, "profileFor", { enumerable: true, get: function () { return profiles_js_2.profileFor; } });
