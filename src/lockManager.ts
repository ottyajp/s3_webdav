import { v2 as webdav } from 'webdav-server';

export class LocalLockManager implements webdav.ILockManager {
    locks: webdav.Lock[] = [];

    constructor(serializedData?: any) {
        if (serializedData) {
            for (const name in serializedData) {
                this[name as keyof LocalLockManager] = serializedData[name];
            }
        }
    }

    getLocks(callback: webdav.ReturnCallback<webdav.Lock[]>): void {
        this.locks = this.locks.filter((lock) => !lock.expired());
        callback(undefined, this.locks);
    }

    setLock(lock: webdav.Lock, callback: webdav.SimpleCallback): void {
        this.locks.push(lock);
        callback(undefined);
    }

    removeLock(uuid: string, callback: webdav.ReturnCallback<boolean>): void {
        for (let index = 0; index < this.locks.length; ++index) {
            if (this.locks[index]!.uuid === uuid) {
                this.locks.splice(index, 1);
                return callback(undefined, true);
            }
        }

        callback(undefined, false);
    }

    getLock(uuid: string, callback: webdav.ReturnCallback<webdav.Lock>): void {
        this.locks = this.locks.filter((lock) => !lock.expired());

        for (const lock of this.locks) {
            if (lock.uuid === uuid) {
                return callback(undefined, lock);
            }
        }

        callback(undefined);
    }

    refresh(uuid: string, timeout: number, callback: webdav.ReturnCallback<webdav.Lock>): void {
        this.getLock(uuid, (e, lock) => {
            if (e || !lock) {
                return callback(e);
            }

            lock.refresh(timeout);
            callback(undefined, lock);
        });
    }
}
