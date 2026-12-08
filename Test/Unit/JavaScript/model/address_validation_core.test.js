'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname,
    '../../../../view/base/web/js/model/address_validation_core.js'), 'utf8');

function loadModel() {
    let model;
    const requests = [];
    const ko = {
        observable: function (initialValue) {
            let value = initialValue;
            return function (newValue) {
                if (arguments.length) {
                    value = newValue;
                }
                return value;
            };
        }
    };
    const jquery = {
        extend: Object.assign,
        ajax: function (options) {
            requests.push(options);
            return {
                done: function (callback) {
                    callback([]);
                    return this;
                },
                fail: function () {
                    return this;
                }
            };
        }
    };

    vm.runInNewContext(source, {
        define: function (dependencies, factory) {
            model = factory(ko, jquery);
        },
        window: {FORM_KEY: 'test-form-key'}
    });
    return {model, requests};
}

function original(street) {
    return {street, city: 'New York', region_id: 43, country_id: 'US', postcode: '10001'};
}

function suggested(street) {
    return {address: {street, city: 'New York', regionId: 43, countryId: 'US', postcode: '10001'}};
}

test('changing only the apartment does not match a suggestion', function () {
    const {model} = loadModel();
    model.updateSuggestedAddresses([suggested(['123 Main St', 'Apt 1'])]);
    assert.equal(model.isSuggestedAddress(original(['123 Main St', 'Apt 2'])), false);
});

test('changing the apartment validates again and sends both lines in street0', function () {
    const {model, requests} = loadModel();
    const address = original(['123 Main St', 'Apt 2']);
    address.store_code = 'default';
    model.updateSuggestedAddresses([suggested(['123 Main St', 'Apt 1'])]);
    let completed = 0;

    model.getSuggestedAddresses(address, function () { completed++; });

    assert.equal(requests.length, 1);
    assert.deepEqual(JSON.parse(requests[0].data), {
        form_key: 'test-form-key', street0: '123 Main St Apt 2', city: 'New York',
        region: 43, country: 'US', postcode: '10001', store_code: 'default'
    });
    assert.equal(requests[0].type, 'POST');
    assert.equal(requests[0].url, '/rest/V1/Taxjar/address_validation/');
    assert.equal(completed, 1);
});

test('identical two-line suggestions still skip validation', function () {
    const {model, requests} = loadModel();
    model.updateSuggestedAddresses([suggested(['123 Main St', 'Apt 1'])]);
    let completed = 0;

    assert.equal(model.isSuggestedAddress(original(['123 Main St', 'Apt 1'])), true);
    model.getSuggestedAddresses(original(['123 Main St', 'Apt 1']), function () { completed++; });
    assert.equal(requests.length, 0);
    assert.equal(completed, 1);
});

test('one-line and empty second-line addresses match without trailing spaces', function () {
    const {model} = loadModel();
    for (const street of [['123 Main St'], ['123 Main St', '']]) {
        model.updateSuggestedAddresses([suggested(street)]);
        assert.equal(model.isSuggestedAddress(original(['123 Main St'])), true);
        assert.equal(model.isSuggestedAddress(original(['123 Main St', ''])), true);
        assert.equal(model.formatAddress(original(street)).street0, '123 Main St');
        assert.equal(model.formatSuggestedAddress(suggested(street).address).street0, '123 Main St');
    }
});

test('removing the apartment does not match a suggestion', function () {
    const {model} = loadModel();
    model.updateSuggestedAddresses([suggested(['123 Main St', 'Apt 1'])]);
    assert.equal(model.isSuggestedAddress(original(['123 Main St'])), false);
});

test('third street lines participate in comparison and request formatting', function () {
    const {model} = loadModel();
    model.updateSuggestedAddresses([suggested(['123 Main St', 'Building A', 'Apt 1'])]);
    assert.equal(model.isSuggestedAddress(original(['123 Main St', 'Building A', 'Apt 2'])), false);
    assert.equal(model.isSuggestedAddress(original(['123 Main St', 'Building A', 'Apt 1'])), true);
    assert.equal(model.formatScopedAddress(original(['123 Main St', 'Building A', 'Apt 2'])).street0,
        '123 Main St Building A Apt 2');
});

test('a combined API suggestion matches the same street split over two lines', function () {
    const {model} = loadModel();
    model.updateSuggestedAddresses([suggested(['123 Main St Apt 1'])]);
    assert.equal(model.isSuggestedAddress(original(['123 Main St', 'Apt 1'])), true);
});

test('formatting preserves the input street arrays', function () {
    const {model} = loadModel();
    const street = Object.freeze(['123 Main St', 'Apt 1']);
    assert.equal(model.formatAddress(original(street)).street0, '123 Main St Apt 1');
    assert.equal(model.formatSuggestedAddress(suggested(street).address).street0, '123 Main St Apt 1');
    assert.deepEqual(street, ['123 Main St', 'Apt 1']);
});

function loadAmd(relativePath, collaborators, globals = {}) {
    let exported;
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../../../../', relativePath), 'utf8'), {
        ...globals,
        define: function (dependencies, factory) {
            exported = factory(...dependencies.map(name => collaborators[name]));
        }
    });
    return exported;
}

test('a line-one-only server response does not match an address with an apartment', function () {
    const {model, requests} = loadModel();
    model.updateSuggestedAddresses([suggested(['123 Main St'])]);
    assert.equal(model.isSuggestedAddress(original(['123 Main St', 'Apt 2'])), false);
    model.getSuggestedAddresses(original(['123 Main St', 'Apt 2']));
    assert.equal(requests.length, 1);
});

for (const id of [0, 1]) {
    test('selecting server response ' + id + ' clears stale apartment data and inputs', function () {
        const {model, requests} = loadModel();
        const values = {};
        const providerStreet = id === 0 ? ['123 Main St', 'Apt 1', 'Floor 2'] :
            {0: '123 Main St', 1: 'Apt 1', 2: 'Floor 2'};
        let address = {...original(providerStreet), telephone: '5551234567'};
        let triggered;
        const provider = {
            get: function () { return address; },
            set: function (key, value) { address = value; },
            trigger: function (key, value) { triggered = value; }
        };
        const jquery = function (selector) {
            return {val: function (value) { values[selector] = value; }};
        };
        jquery.extend = Object.assign;
        const component = loadAmd('view/frontend/web/js/view/suggested_address_checkout_step.js', {
            ko: {observable: () => function () {}, computed: function () {}},
            jquery,
            uiComponent: {extend: value => value},
            'Magento_Checkout/js/model/step-navigator': {},
            'Magento_Checkout/js/model/quote': {},
            uiRegistry: {get: () => provider},
            'Taxjar_SalesTax/js/model/address_validation_core': model
        });
        model.getSuggestedAddresses({...address, street: Object.values(providerStreet)});
        const sentStreet = JSON.parse(requests[0].data).street0;
        // The original echoes street0; a suggestion also returns one combined street string.
        model.updateSuggestedAddresses([
            suggested([sentStreet]), suggested(['123 MAIN ST APT 1 FLOOR 2'])
        ]);
        const expected = model.suggestedAddresses()[id].address.street[0];

        component.updateQuoteAddress(id);

        assert.deepEqual(Array.from(address.street), [expected, '', '']);
        assert.equal(values['.form-shipping-address input[name="street[0]"]'], expected);
        assert.equal(values['.form-shipping-address input[name="street[1]"]'], '');
        assert.equal(values['.form-shipping-address input[name="street[2]"]'], '');
        assert.equal(triggered, address);
        assert.equal(model.formatAddress(address).street0, expected);
        assert.equal(model.isSuggestedAddress(address), true);
        assert.equal(address.taxjar_attributes.suggestedAddress, id !== 0);
    });
}

for (const street of [['123 Main St', 'Apt 2'], {0: '123 Main St', 1: 'Apt 2', 2: 'Floor 3'}]) {
    test('live checkout changes listen to every street line and validate the full provider street', function () {
        const {model, requests} = loadModel();
        let registration;
        const jquery = function () {
            return {on: function (event, selector, handler) { registration = {event, selector, handler}; }};
        };
        jquery.map = (items, callback) => Object.values(items).map(callback);
        const applyMixin = loadAmd('view/frontend/web/js/view/shipping.js', {
            ko: {}, jquery,
            'Magento_Checkout/js/model/quote': {getStoreCode: () => 'default'},
            'Magento_Customer/js/model/address-list': () => [],
            'Taxjar_SalesTax/js/model/address_validation_core': model
        }, {document: {}});
        const mixin = applyMixin({extend: value => value});
        const providerData = {...original(street)};
        mixin.initialize.call({
            _super: function () {},
            source: {get: function (key) {
                return key.split('.').slice(1).reduce((value, part) => value[part], providerData);
            }}
        });
        assert.equal(registration.event, 'change');
        assert.ok(registration.selector.includes('[name^="street["]') ||
            registration.selector.includes('[name="street[1]"]'), 'apartment inputs must trigger validation');
        model.updateSuggestedAddresses([suggested(['123 Main St Apt 1'])]);
        registration.handler();
        assert.equal(requests.length, 1);
        assert.equal(JSON.parse(requests[0].data).street0, Object.values(street).join(' '));
        assert.equal(JSON.parse(requests[0].data).store_code, 'default');
    });
}
