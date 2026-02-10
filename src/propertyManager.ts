import { v2 as webdav } from 'webdav-server';

export class LocalPropertyManager implements webdav.IPropertyManager {
    properties: webdav.PropertyBag = {};

    constructor(serializedData?: any) {
        if (serializedData) {
            for (const name in serializedData) {
                this[name as keyof LocalPropertyManager] = serializedData[name];
            }
        }
    }

    setProperty(name: string, value: webdav.ResourcePropertyValue, attributes: webdav.PropertyAttributes, callback: webdav.SimpleCallback): void {
        this.properties[name] = {
            value, attributes,
        };
        callback(undefined);
    }

    getProperty(name: string, callback: webdav.Return2Callback<webdav.ResourcePropertyValue, webdav.PropertyAttributes>): void {
        const property = this.properties[name];
        callback(property ? undefined : webdav.Errors.PropertyNotFound, property?.value, property?.attributes);
    }

    removeProperty(name: string, callback: webdav.SimpleCallback): void {
        delete this.properties[name];
        callback(undefined);
    }

    getProperties(callback: webdav.ReturnCallback<webdav.PropertyBag>, byCopy: boolean = false): void {
        callback(undefined, byCopy ? this.properties : JSON.parse(JSON.stringify(this.properties)));
    }
}
